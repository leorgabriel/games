import * as THREE from "three";
import type { FpsBox } from "../../../../../games/fps/shared/map";
import { boxSolid, Occupancy, type Solid, type Vec3 } from "./occupancy";

export type BoxSurface = Exclude<FpsBox["material"], "clip">;

/**
 * Malha das caixas do mapa, uma geometria por material (uma chamada de desenho cada):
 *  - sem as faces escondidas: a de baixo das caixas no chão, as que encostam em outra caixa e as
 *    partes de face que ficam dentro de outra caixa; faces coplanares sobrepostas (topos de muros
 *    que se cruzam) só são desenhadas uma vez, o que acaba com o z-fighting;
 *  - faces subdivididas perto das bordas, para a oclusão ambiente assada por vértice escurecer
 *    o pé das paredes e os cantos sem escurecer a parede inteira;
 *  - UV em metros com deslocamento e tom sorteados por caixa, para a repetição não alinhar;
 *  - acabamentos: capa chanfrada no topo dos muros, molduras nos caixotes e cintas nas portas.
 *
 * Nada disso muda a colisão: os acabamentos saem no máximo alguns centímetros da caixa.
 */
export type BoxGeometryOptions = {
  /** Metros cobertos por uma repetição da textura de cada material. */
  tile: (surface: BoxSurface) => number;
  /** Faces viradas para fora da muralha (|coordenada| >= halfSize) nunca são vistas. */
  halfSize: number;
};

type Buffers = { positions: number[]; normals: number[]; uvs: number[]; colors: number[]; indices: number[] };
const EPS = 1e-4;
/** Distâncias das bordas onde a face ganha uma linha de vértices a mais (para a oclusão). */
const BANDS = [0.3, 0.9];

/** Material da capa de cada tipo de muro (os de barro levam pedra; os de reboco, arenito). */
const COPING: Partial<Record<BoxSurface, BoxSurface>> = { clay: "stone", stone: "stone", plaster: "sandstone", sandstone: "sandstone" };

/** Sorteio determinístico por caixa (o mesmo mapa sai igual em toda máquina). */
function hash(index: number, salt: number): number {
  let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return ((h >>> 0) % 10000) / 10000;
}

/** Tom da caixa: brilho de 0,9 a 1,06 e um leve puxão para o quente ou o frio. */
function tintFor(index: number, scale = 1): Vec3 {
  const light = (0.9 + hash(index, 1) * 0.16) * scale;
  const warm = (hash(index, 2) - 0.5) * 0.08;
  return [light * (1 + warm), light, light * (1 - warm)];
}

/** Eixos (u, v) do plano de uma face de normal no eixo `axis`. */
const PLANE_AXES: [number, number][] = [[2, 1], [0, 2], [0, 1]];

type Rect = { u0: number; u1: number; v0: number; v1: number };

/** Retângulo menos uma lista de buracos (todos no mesmo plano), em pedaços retangulares. */
export function subtractRects(rect: Rect, holes: Rect[]): Rect[] {
  let pieces = [rect];
  for (const hole of holes) {
    const next: Rect[] = [];
    for (const p of pieces) {
      if (hole.u0 >= p.u1 - EPS || hole.u1 <= p.u0 + EPS || hole.v0 >= p.v1 - EPS || hole.v1 <= p.v0 + EPS) { next.push(p); continue; }
      const mu0 = Math.max(p.u0, hole.u0), mu1 = Math.min(p.u1, hole.u1);
      if (hole.u0 > p.u0 + EPS) next.push({ ...p, u1: hole.u0 });
      if (hole.u1 < p.u1 - EPS) next.push({ ...p, u0: hole.u1 });
      if (hole.v0 > p.v0 + EPS) next.push({ u0: mu0, u1: mu1, v0: p.v0, v1: hole.v0 });
      if (hole.v1 < p.v1 - EPS) next.push({ u0: mu0, u1: mu1, v0: hole.v1, v1: p.v1 });
    }
    pieces = next;
  }
  return pieces.filter((p) => p.u1 - p.u0 > 1e-3 && p.v1 - p.v0 > 1e-3);
}

/**
 * A caixa `other` esconde a face (eixo, sinal, plano `c`) da caixa `self`? Esconde quando ocupa o
 * espaço logo à frente da face (encostada ou atravessando). Se as duas têm face coplanar virada
 * para o mesmo lado, só a de menor índice é desenhada.
 */
function hides(other: Solid, otherIndex: number, selfIndex: number, axis: number, sign: number, c: number): boolean {
  const lo = other.min[axis], hi = other.max[axis];
  if (sign > 0) return (lo <= c + EPS && hi > c + EPS) || (Math.abs(hi - c) <= EPS && lo < c - EPS && otherIndex < selfIndex);
  return (hi >= c - EPS && lo < c - EPS) || (Math.abs(lo - c) <= EPS && hi > c + EPS && otherIndex < selfIndex);
}

function splits(a: number, b: number): number[] {
  const points = [a, b];
  for (const d of BANDS) {
    if (a + d < b - 0.15) points.push(a + d);
    if (b - d > a + 0.15) points.push(b - d);
  }
  points.sort((x, y) => x - y);
  return points.filter((value, index) => index === 0 || value - points[index - 1] > 0.08);
}

class Builder {
  readonly buffers = new Map<BoxSurface, Buffers>();
  constructor(private readonly occupancy: Occupancy, private readonly tile: (surface: BoxSurface) => number) {}

  private target(surface: BoxSurface): Buffers {
    let b = this.buffers.get(surface);
    if (!b) { b = { positions: [], normals: [], uvs: [], colors: [], indices: [] }; this.buffers.set(surface, b); }
    return b;
  }

  /**
   * Face plana em grade (`us` x `vs`), normal no eixo `axis` com sinal `sign`, no plano `c`.
   * `uvOffset` desloca a textura (por caixa) e `tint` multiplica a cor junto com a oclusão.
   */
  grid(surface: BoxSurface, axis: number, sign: number, c: number, us: number[], vs: number[], uvOffset: [number, number], tint: Vec3, ao = true) {
    const b = this.target(surface);
    const [ua, va] = PLANE_AXES[axis];
    const tile = this.tile(surface);
    const n: Vec3 = [0, 0, 0]; n[axis] = sign;
    const base = b.positions.length / 3;
    for (const v of vs) for (const u of us) {
      const p: Vec3 = [0, 0, 0]; p[axis] = c; p[ua] = u; p[va] = v;
      b.positions.push(p[0], p[1], p[2]);
      b.normals.push(n[0], n[1], n[2]);
      // Topo: (x, z). Paredes: (horizontal, altura); a altura sem deslocamento, para as fiadas de
      // tijolo começarem alinhadas com o chão.
      if (axis === 1) b.uvs.push((p[0] + uvOffset[0]) / tile, (p[2] + uvOffset[1]) / tile);
      else b.uvs.push((u + uvOffset[0]) / tile, v / tile);
      const light = ao ? this.occupancy.occlusion(p, n) : 1;
      b.colors.push(tint[0] * light, tint[1] * light, tint[2] * light);
    }
    // Sentido anti-horário visto de fora: confere com o produto vetorial do primeiro quadrado.
    const e1: Vec3 = [0, 0, 0], e2: Vec3 = [0, 0, 0]; e1[ua] = 1; e2[va] = 1;
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const flip = cross[axis] * sign < 0;
    const row = us.length;
    for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < row - 1; i++) {
      const a = base + j * row + i, bb = a + 1, cc = a + row + 1, d = a + row;
      if (flip) b.indices.push(a, cc, bb, a, d, cc); else b.indices.push(a, bb, cc, a, cc, d);
    }
  }

  /** Quadrilátero solto (chanfros), com normal própria; UV pelo eixo dominante da normal. */
  quad(surface: BoxSurface, corners: Vec3[], normal: Vec3, uvOffset: [number, number], tint: Vec3) {
    const b = this.target(surface);
    const tile = this.tile(surface);
    const base = b.positions.length / 3;
    const dominant = Math.abs(normal[1]) >= Math.max(Math.abs(normal[0]), Math.abs(normal[2])) ? 1 : Math.abs(normal[0]) > Math.abs(normal[2]) ? 0 : 2;
    const [ua, va] = PLANE_AXES[dominant];
    for (const p of corners) {
      b.positions.push(p[0], p[1], p[2]);
      b.normals.push(normal[0], normal[1], normal[2]);
      if (dominant === 1) b.uvs.push((p[0] + uvOffset[0]) / tile, (p[2] + uvOffset[1]) / tile);
      else b.uvs.push((p[ua] + uvOffset[0]) / tile, p[va] / tile);
      const light = this.occupancy.occlusion(p, normal);
      b.colors.push(tint[0] * light, tint[1] * light, tint[2] * light);
    }
    const [p0, p1, p2] = corners;
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const flip = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0;
    if (flip) b.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else b.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Caixa inteira sem recorte (acabamentos pequenos); a face de baixo só fora do chão. */
  solidBox(surface: BoxSurface, min: Vec3, max: Vec3, uvOffset: [number, number], tint: Vec3) {
    for (let axis = 0; axis < 3; axis++) for (const sign of [1, -1]) {
      if (axis === 1 && sign < 0 && min[1] <= EPS) continue;
      const [ua, va] = PLANE_AXES[axis];
      this.grid(surface, axis, sign, sign > 0 ? max[axis] : min[axis], [min[ua], max[ua]], [min[va], max[va]], uvOffset, tint);
    }
  }

  /** Capa de muro: laje com os quatro cantos de cima chanfrados. */
  coping(surface: BoxSurface, min: Vec3, max: Vec3, bevel: number, uvOffset: [number, number], tint: Vec3) {
    const [x0, y0, z0] = min, [x1, y1, z1] = max;
    const ym = y1 - bevel;
    // Fundo (aparece na aba que sai do muro) e laterais retas.
    this.grid(surface, 1, -1, y0, [x0, x1], [z0, z1], uvOffset, tint, false);
    this.grid(surface, 0, 1, x1, [z0, z1], [y0, ym], uvOffset, tint);
    this.grid(surface, 0, -1, x0, [z0, z1], [y0, ym], uvOffset, tint);
    this.grid(surface, 2, 1, z1, [x0, x1], [y0, ym], uvOffset, tint);
    this.grid(surface, 2, -1, z0, [x0, x1], [y0, ym], uvOffset, tint);
    // Topo recuado e os quatro chanfros a 45°.
    const [ix0, ix1, iz0, iz1] = [x0 + bevel, x1 - bevel, z0 + bevel, z1 - bevel];
    this.grid(surface, 1, 1, y1, splits(ix0, ix1), [iz0, iz1], uvOffset, tint);
    const s = Math.SQRT1_2;
    this.quad(surface, [[x1, ym, z0], [x1, ym, z1], [ix1, y1, iz1], [ix1, y1, iz0]], [s, s, 0], uvOffset, tint);
    this.quad(surface, [[x0, ym, z1], [x0, ym, z0], [ix0, y1, iz0], [ix0, y1, iz1]], [-s, s, 0], uvOffset, tint);
    this.quad(surface, [[x1, ym, z1], [x0, ym, z1], [ix0, y1, iz1], [ix1, y1, iz1]], [0, s, s], uvOffset, tint);
    this.quad(surface, [[x0, ym, z0], [x1, ym, z0], [ix1, y1, iz0], [ix0, y1, iz0]], [0, s, -s], uvOffset, tint);
  }
}

/** Muro alto o bastante para ganhar capa (os degraus, plataformas e caixotes não ganham). */
const isWall = (box: FpsBox) => COPING[box.material as BoxSurface] !== undefined && box.height >= 2.4 && box.y <= EPS;

export function buildBoxGeometry(boxes: FpsBox[], options: BoxGeometryOptions): Map<BoxSurface, THREE.BufferGeometry> {
  const visible = boxes.filter((box) => box.material !== "clip");
  const solids = visible.map(boxSolid);
  const builder = new Builder(new Occupancy(solids), options.tile);

  visible.forEach((box, index) => {
    const surface = box.material as BoxSurface;
    const self = solids[index];
    const offset: [number, number] = [hash(index, 3) * 7.3, hash(index, 4) * 7.3];
    const wood = surface === "wood";
    const tint = tintFor(index, wood ? 0.95 : 1);
    const capped = isWall(box);
    for (let axis = 0; axis < 3; axis++) for (const sign of [1, -1]) {
      // Fundo no chão, topo debaixo da capa, e faces viradas para fora da muralha: não aparecem.
      if (axis === 1 && sign < 0 && self.min[1] <= EPS) continue;
      if (axis === 1 && sign > 0 && capped) continue;
      const c = sign > 0 ? self.max[axis] : self.min[axis];
      if (axis !== 1 && sign * c >= options.halfSize - 1e-3) continue;
      const [ua, va] = PLANE_AXES[axis];
      const face: Rect = { u0: self.min[ua], u1: self.max[ua], v0: self.min[va], v1: self.max[va] };
      const holes: Rect[] = [];
      solids.forEach((other, otherIndex) => {
        if (otherIndex === index) return;
        if (other.max[ua] <= face.u0 + EPS || other.min[ua] >= face.u1 - EPS || other.max[va] <= face.v0 + EPS || other.min[va] >= face.v1 - EPS) return;
        if (!hides(other, otherIndex, index, axis, sign, c)) return;
        holes.push({ u0: Math.max(face.u0, other.min[ua]), u1: Math.min(face.u1, other.max[ua]), v0: Math.max(face.v0, other.min[va]), v1: Math.min(face.v1, other.max[va]) });
      });
      for (const piece of subtractRects(face, holes)) {
        builder.grid(surface, axis, sign, c, splits(piece.u0, piece.u1), splits(piece.v0, piece.v1), offset, tint);
      }
    }

    if (capped) {
      // Alturas diferentes por muro: duas capas que se cruzam nunca ficam coplanares.
      const overhang = 0.05, thickness = 0.1 + (index % 4) * 0.018;
      builder.coping(COPING[surface]!, [self.min[0] - overhang, self.max[1], self.min[2] - overhang], [self.max[0] + overhang, self.max[1] + thickness, self.max[2] + overhang], 0.035, offset, tintFor(index + 101, 1.04));
    } else if (wood) {
      // Moldura de tábuas nas doze arestas do caixote, um pouco mais escura e saltada 1,5 cm.
      const frame = Math.min(0.09, Math.min(box.width, box.depth, box.height) * 0.12), out = 0.015;
      const [x0, y0, z0] = self.min, [x1, y1, z1] = self.max;
      const dark = tintFor(index + 37, 0.68);
      for (const [cx, cz] of [[x0, z0], [x0, z1], [x1, z0], [x1, z1]]) {
        const sx = cx === x0 ? 1 : -1, sz = cz === z0 ? 1 : -1;
        // Montantes verticais (saltam um pouco mais para não ficarem coplanares com as travessas).
        const o = out + 0.004;
        builder.solidBox("wood", [Math.min(cx - sx * o, cx + sx * frame), y0, Math.min(cz - sz * o, cz + sz * frame)], [Math.max(cx - sx * o, cx + sx * frame), y1, Math.max(cz - sz * o, cz + sz * frame)], offset, dark);
      }
      for (const y of [y0 + frame / 2, y1 - frame / 2]) {
        const ya = Math.max(y0, y - frame / 2), yb = y + frame / 2 + (y > y0 + frame ? out : 0);
        for (const cz of [z0, z1]) {
          const sz = cz === z0 ? 1 : -1;
          builder.solidBox("wood", [x0 + frame, ya, Math.min(cz - sz * out, cz + sz * frame)], [x1 - frame, yb, Math.max(cz - sz * out, cz + sz * frame)], offset, dark);
        }
        for (const cx of [x0, x1]) {
          const sx = cx === x0 ? 1 : -1;
          builder.solidBox("wood", [Math.min(cx - sx * out, cx + sx * frame), ya, z0 + frame], [Math.max(cx - sx * out, cx + sx * frame), yb, z1 - frame], offset, dark);
        }
      }
    } else if (surface === "door") {
      // Duas cintas de ferro atravessando a folha, saltadas 1,5 cm dos dois lados.
      const alongX = box.width >= box.depth;
      const band = 0.14, out = 0.015, inset = 0.06;
      for (const at of [0.2, 0.76]) {
        const y = self.min[1] + box.height * at;
        const min: Vec3 = alongX ? [self.min[0] + inset, y, self.min[2] - out] : [self.min[0] - out, y, self.min[2] + inset];
        const max: Vec3 = alongX ? [self.max[0] - inset, y + band, self.max[2] + out] : [self.max[0] + out, y + band, self.max[2] - inset];
        builder.solidBox("door", min, max, offset, [0.2, 0.19, 0.18]);
      }
    }
  });

  const result = new Map<BoxSurface, THREE.BufferGeometry>();
  for (const [surface, b] of builder.buffers) result.set(surface, toGeometry(b));
  return result;
}

function toGeometry(b: Buffers): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(b.positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(b.normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(b.uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(b.colors, 3));
  geometry.setIndex(b.positions.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(b.indices, 1) : new THREE.Uint16BufferAttribute(b.indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * Chão em grade de `step` metros, com oclusão por vértice: escurece junto das paredes e
 * debaixo dos caixotes, o que "assenta" as caixas no chão.
 */
export function buildGround(halfSize: number, tile: number, occupancy: Occupancy | null, step = 0.6): THREE.BufferGeometry {
  const extent = halfSize + 1;
  const count = Math.ceil((extent * 2) / step) + 1;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) {
    const x = -extent + Math.min(i * step, extent * 2), z = -extent + Math.min(j * step, extent * 2);
    positions.push(x, 0, z); normals.push(0, 1, 0); uvs.push(x / tile, z / tile);
    const light = occupancy ? occupancy.occlusion([x, 0, z], [0, 1, 0]) : 1;
    colors.push(light, light, light);
  }
  for (let j = 0; j < count - 1; j++) for (let i = 0; i < count - 1; i++) {
    const a = j * count + i, b = a + 1, c = a + count + 1, d = a + count;
    indices.push(a, c, b, a, d, c);
  }
  return toGeometry({ positions, normals, uvs, colors, indices });
}

export const occupancyFor = (boxes: FpsBox[]) => new Occupancy(boxes.filter((box) => box.material !== "clip").map(boxSolid));
