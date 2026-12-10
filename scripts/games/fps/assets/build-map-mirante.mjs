// Converte docs/referencias/mapa/Map1/3d-model.fbx (mapa low-poly de licença livre de
// royalties) no mapa "Mirante" do FPS:
//   client/public/models/fps/mirante.glb   — o visual, malha original em metros, por tipo de superfície
//   games/fps/shared/maps/mirante.ts       — colisão em caixas, pontos de surgimento e rota dos bots
//
//   node scripts/games/fps/assets/build-map-mirante.mjs
//
// O motor só colide com caixas alinhadas aos eixos. Por isso a malha é voxelizada (grade de
// 8 unidades, 20 cm) com raios verticais e os voxels são fundidos em caixas. O arquivo está em
// unidades do Hammer (1 u = 1 polegada), as mesmas do FPS_PHYSICS: degraus de 16 u sobem andando.
// Colunas sem geometria (o vazio em volta) viram paredes invisíveis altas.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGlb, loadFbxTools } from "./glb.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const SOURCE = path.join(root, "docs/referencias/mapa/Map1/3d-model.fbx");
const OUT_GLB = path.join(root, "client/public/models/fps/mirante.glb");
const OUT_TS = path.join(root, "games/fps/shared/maps/mirante.ts");

const UNIT = 0.0254; // metros por unidade
const R = 8; // voxel, em unidades
const X_ALIGN = 0.6; // os vértices do arquivo caem em x ≡ 0,6 (mod 8)
const WALL_TOP = 720; // altura das paredes invisíveis, em unidades
const HEADROOM = 9; // 72 u em voxels: altura do jogador em pé
const BODY = 3; // 24 u em voxels: meia largura do jogador (16 u) com folga para a rota não raspar quinas
const STEP = 2; // 16 u em voxels: subida sem pular (o stepSize é 18 u)

const { THREE, parseFbx } = await loadFbxTools(root);
const scene = parseFbx(fs.readFileSync(SOURCE));
scene.updateMatrixWorld(true);

// ---------- classificação das peças ----------
const FOLIAGE = /^Group_(10[3-9]|11[0-4]|14[4-9]|15[0-8])$/;
const POLES = /^Group_16[4-8]$/;
/** Tipo visual de cada triângulo; folhagem e postes finos não colidem. */
function classify(object, material, normalY) {
  if (FOLIAGE.test(object.name)) return "leaves";
  if (POLES.test(object.name)) return "metal";
  if (/^trunk/.test(object.name)) return "trunk";
  const c = material?.color;
  if (c && Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) > 0.15) {
    // Cores do arquivo: marrons viram madeira, as vivas ficam como detalhe pintado.
    return c.getHSL({}).h < 0.15 ? "wood" : "accent:" + c.getHexString();
  }
  if (object.name === "Layer0_001") return normalY > 0.6 ? "floor" : "wall";
  return "prop";
}

const triangles = []; // { a, b, c, kind, collide }
const v = new THREE.Vector3();
scene.traverse((object) => {
  if (!object.isMesh) return;
  const geometry = object.geometry;
  const position = geometry.attributes.position;
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const materials = [object.material].flat();
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
  const point = (i) => { v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(object.matrixWorld); return [v.x, v.y, v.z]; };
  for (const group of groups) {
    const material = materials[group.materialIndex ?? 0];
    for (let i = group.start; i < Math.min(count, group.start + group.count); i += 3) {
      const a = point(i), b = point(i + 1), c = point(i + 2);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
      const length = Math.hypot(...n);
      if (length < 1e-6) continue;
      const kind = classify(object, material, n[1] / length);
      triangles.push({ a, b, c, normal: n.map((x) => x / length), kind, collide: kind !== "leaves" && kind !== "metal" });
    }
  }
});

// ---------- voxelização por raios verticais ----------
const solidTris = triangles.filter((t) => t.collide);
let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (const t of solidTris) for (const p of [t.a, t.b, t.c]) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
const X0 = Math.floor((min[0] - X_ALIGN) / R) * R + X_ALIGN, Z0 = Math.floor(min[2] / R) * R;
const NX = Math.ceil((max[0] - X0) / R), NZ = Math.ceil((max[2] - Z0) / R);
const NY = Math.max(Math.ceil(max[1] / R) + 1, Math.ceil(WALL_TOP / R));
const CX = X0 + NX * R / 2, CZ = Z0 + NZ * R / 2; // centro do mapa: vira a origem
const at = (i, j, k) => i + NX * (k + NZ * j);

const columns = Array.from({ length: NX * NZ }, () => []);
for (const { a, b, c } of solidTris) {
  const ux = b[0] - a[0], uz = b[2] - a[2], wx = c[0] - a[0], wz = c[2] - a[2];
  const det = ux * wz - uz * wx;
  if (Math.abs(det) < 1e-6) continue; // face vertical: os raios verticais não a cruzam
  const up = -det > 0; // (u × w).y
  const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - X0) / R - 0.5)), i1 = Math.min(NX - 1, Math.ceil((Math.max(a[0], b[0], c[0]) - X0) / R));
  const k0 = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - Z0) / R - 0.5)), k1 = Math.min(NZ - 1, Math.ceil((Math.max(a[2], b[2], c[2]) - Z0) / R));
  for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) {
    // Leve deslocamento do centro para o raio não passar exatamente numa aresta.
    const px = X0 + (i + 0.5) * R + 0.013, pz = Z0 + (k + 0.5) * R + 0.017;
    const s = ((px - a[0]) * wz - (pz - a[2]) * wx) / det, t = ((pz - a[2]) * ux - (px - a[0]) * uz) / det;
    if (s < 0 || t < 0 || s + t > 1) continue;
    columns[i + k * NX].push([a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1]), up ? 1 : -1]);
  }
}
// Descendo do céu: face para cima = entra no sólido; face para baixo = sai dele.
// 1 = sólido do mapa, 2 = parede invisível do vazio em volta.
const solid = new Uint8Array(NX * NY * NZ);
const hasGeometry = new Uint8Array(NX * NZ);
for (let i = 0; i < NX; i++) for (let k = 0; k < NZ; k++) {
  const hits = columns[i + k * NX].sort((p, q) => q[0] - p[0]);
  const spans = []; let inside = false, top = 0, last;
  for (const [y, sign] of hits) {
    if (last && Math.abs(last[0] - y) < 0.5 && last[1] === sign) continue; // face duplicada
    last = [y, sign];
    if (sign > 0 && !inside) { inside = true; top = y; } else if (sign < 0 && inside) { inside = false; spans.push([y, top]); }
  }
  if (inside) spans.push([0, top]);
  for (const [y0, y1] of spans) for (let j = Math.max(0, Math.round(y0 / R)); j < Math.min(NY, Math.round(y1 / R)); j++) { solid[at(i, j, k)] = 1; hasGeometry[i + k * NX] = 1; }
  if (!hasGeometry[i + k * NX]) for (let j = 0; j < Math.ceil(WALL_TOP / R); j++) solid[at(i, j, k)] = 2;
}

// ---------- caixas: fusão gulosa (x, depois z, depois y) ----------
const boxes = [];
{
  const used = new Uint8Array(solid.length);
  for (let j = 0; j < NY; j++) for (let k = 0; k < NZ; k++) for (let i = 0; i < NX; i++) {
    const type = solid[at(i, j, k)];
    if (!type || used[at(i, j, k)]) continue;
    const free = (a, b, c) => a < NX && b < NY && c < NZ && solid[at(a, b, c)] === type && !used[at(a, b, c)];
    let w = 1; while (free(i + w, j, k)) w++;
    let d = 1; grow: for (;;) { for (let a = 0; a < w; a++) if (!free(i + a, j, k + d)) break grow; d++; }
    let h = 1; rise: for (;;) { for (let c = 0; c < d; c++) for (let a = 0; a < w; a++) if (!free(i + a, j + h, k + c)) break rise; h++; }
    for (let b = 0; b < h; b++) for (let c = 0; c < d; c++) for (let a = 0; a < w; a++) used[at(i + a, j + b, k + c)] = 1;
    boxes.push([i, j, k, w, h, d, type]);
  }
}

// ---------- navegação: pisos onde um jogador cabe de pé ----------
const isSolid = (i, j, k) => i < 0 || k < 0 || i >= NX || k >= NZ || j < 0 ? true : j >= NY ? false : solid[at(i, j, k)] !== 0;
/** Pisos de cada coluna: topo de sólido com 72 u livres acima. */
const floors = Array.from({ length: NX * NZ }, (_, c) => {
  const i = c % NX, k = Math.floor(c / NX), list = [];
  if (!hasGeometry[c]) return list;
  for (let j = 0; j < NY - HEADROOM; j++) {
    if ((j > 0 && !isSolid(i, j - 1, k)) || isSolid(i, j, k)) continue;
    let clear = true; for (let h = 0; h < HEADROOM; h++) if (isSolid(i, j + h, k)) { clear = false; break; }
    if (clear) list.push(j);
  }
  return list;
});
/** O corpo inteiro cabe: acima da altura de um degrau, nada sólido no quadrado do jogador. */
function fits(i, k, j) {
  for (let a = -BODY; a <= BODY; a++) for (let c = -BODY; c <= BODY; c++) {
    if (i + a < 0 || k + c < 0 || i + a >= NX || k + c >= NZ || !hasGeometry[i + a + (k + c) * NX]) return false;
    for (let h = STEP + 1; h < HEADROOM; h++) if (isSolid(i + a, j + h, k + c)) return false;
  }
  return true;
}
const nodeKey = (i, k, j) => (j * NZ + k) * NX + i;
const walkable = new Map();
for (let c = 0; c < NX * NZ; c++) for (const j of floors[c]) { const i = c % NX, k = Math.floor(c / NX); if (fits(i, k, j)) walkable.set(nodeKey(i, k, j), true); }
/**
 * Piso andável na coluna (i, k) a no máximo um degrau de `j`. Descendo, o corpo ainda está
 * na altura de cima quando entra na coluna: o teto dela precisa deixar passar dali.
 */
const fitsCache = new Map();
function fitsAt(i, k, j) {
  const key = nodeKey(i, k, j);
  let value = fitsCache.get(key);
  if (value === undefined) { value = fits(i, k, j); fitsCache.set(key, value); }
  return value;
}
function stepTo(i, k, j) {
  if (i < 0 || k < 0 || i >= NX || k >= NZ) return -1;
  let best = -1;
  for (const f of floors[i + k * NX]) {
    if (Math.abs(f - j) > STEP || !walkable.has(nodeKey(i, k, f)) || (f < j && !fitsAt(i, k, j))) continue;
    if (best < 0 || Math.abs(f - j) < Math.abs(best - j)) best = f;
  }
  return best;
}
// Fica só a maior região ligada por passos: o topo de um caixote ou um telhado isolado não conta.
{
  let biggest = new Set();
  const visited = new Set();
  for (const key of walkable.keys()) {
    if (visited.has(key)) continue;
    const j0 = Math.floor(key / (NX * NZ)), rest = key % (NX * NZ);
    const region = new Set([key]), queue = [[rest % NX, Math.floor(rest / NX), j0]];
    visited.add(key);
    while (queue.length) {
      const n = queue.pop();
      for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
        const i = n[0] + a, k = n[1] + c, j = stepTo(i, k, n[2]); if (j < 0) continue;
        const next = nodeKey(i, k, j); if (visited.has(next)) continue;
        visited.add(next); region.add(next); queue.push([i, k, j]);
      }
    }
    if (region.size > biggest.size) biggest = region;
  }
  for (const key of [...walkable.keys()]) if (!biggest.has(key)) walkable.delete(key);
  console.log(`área andável principal: ${(biggest.size * (R * UNIT) ** 2).toFixed(0)} m²`);
}
const cellOf = (x, z) => [Math.floor((x - X0) / R), Math.floor((z - Z0) / R)];
/** Nó andável mais próximo de um ponto (em unidades), preferindo o piso mais alto sob ele. */
function nodeNear(x, z, maxRadius = 12) {
  const [ci, ck] = cellOf(x, z);
  for (let r = 0; r <= maxRadius; r++) for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) {
    if (Math.max(Math.abs(a), Math.abs(c)) !== r) continue;
    const i = ci + a, k = ck + c; if (i < 0 || k < 0 || i >= NX || k >= NZ) continue;
    const list = floors[i + k * NX].filter((f) => walkable.has(nodeKey(i, k, f)));
    if (list.length) return [i, k, Math.max(...list)];
  }
  throw new Error(`sem piso andável perto de ${x}, ${z}`);
}
/** A* em 8 direções, só por passos que valem nos dois sentidos (subir e descer um degrau). */
function findPath(from, to) {
  const goal = nodeKey(...to), start = nodeKey(...from);
  const open = new Map([[start, from]]), g = new Map([[start, 0]]), came = new Map();
  const h = (n) => Math.hypot(n[0] - to[0], n[1] - to[1]);
  while (open.size) {
    let bestKey, best, bestF = Infinity;
    for (const [key, n] of open) { const f = g.get(key) + h(n); if (f < bestF) { bestF = f; bestKey = key; best = n; } }
    if (bestKey === goal) { const path = [best]; let key = goal; while (came.has(key)) { const prev = came.get(key); path.unshift(prev); key = nodeKey(...prev); } return path; }
    open.delete(bestKey);
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
      if (!a && !c) continue;
      const i = best[0] + a, k = best[1] + c, j = stepTo(i, k, best[2]);
      if (j < 0) continue;
      if (a && c && (stepTo(best[0] + a, best[1], best[2]) < 0 || stepTo(best[0], best[1] + c, best[2]) < 0)) continue; // sem cortar quina
      const key = nodeKey(i, k, j), cost = g.get(bestKey) + Math.hypot(a, c) + 0.3 * Math.abs(j - best[2]);
      if (cost < (g.get(key) ?? Infinity)) { g.set(key, cost); came.set(key, best); open.set(key, [i, k, j]); }
    }
  }
  throw new Error(`sem caminho entre ${from} e ${to}`);
}
/** Linha reta andável entre dois nós (amostrada a cada 2 u, sempre no mesmo piso ou um degrau acima/abaixo). */
function straight(from, to) {
  const x0 = X0 + (from[0] + 0.5) * R, z0 = Z0 + (from[1] + 0.5) * R, x1 = X0 + (to[0] + 0.5) * R, z1 = Z0 + (to[1] + 0.5) * R;
  const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2);
  let j = from[2];
  for (let s = 1; s <= steps; s++) {
    const [i, k] = cellOf(x0 + (x1 - x0) * s / steps, z0 + (z1 - z0) * s / steps);
    j = stepTo(i, k, j);
    if (j < 0) return false;
  }
  return j === to[2];
}
/** Puxa o barbante: mantém só os cantos necessários do caminho. */
function simplify(path) {
  const out = [path[0]]; let anchor = 0;
  while (anchor < path.length - 1) {
    let far = anchor + 1;
    for (let n = path.length - 1; n > anchor + 1; n--) if (straight(path[anchor], path[n])) { far = n; break; }
    out.push(path[far]); anchor = far;
  }
  return out;
}

const toMeters = (node) => ({ x: +((X0 + (node[0] + 0.5) * R - CX) * UNIT).toFixed(2), y: +(node[2] * R * UNIT).toFixed(3), z: +((Z0 + (node[1] + 0.5) * R - CZ) * UNIT).toFixed(2) });

// Marcadores pintados no arquivo: vermelho ao norte (TR) e azul ao sudoeste (CT).
const TR_BASE = [242, -1159], CT_BASE = [-541, 1118];
// Circuito da patrulha (em unidades do arquivo): base TR, rua leste, praça sul, base CT, lado oeste, praça norte.
const ROUTE = [TR_BASE, [841, -322], [882, 768], [205, 644], CT_BASE, [-679, 593], [-359, 6], [-599, -679], [241, -639]];
const keyNodes = ROUTE.map(([x, z]) => nodeNear(x, z));
const waypoints = [];
for (let n = 0; n < keyNodes.length; n++) {
  const path = simplify(findPath(keyNodes[n], keyNodes[(n + 1) % keyNodes.length]));
  for (const point of path.slice(0, -1).map(toMeters)) {
    const last = waypoints[waypoints.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.z - last.z) > 1) waypoints.push(point);
  }
}

// Pontos de surgimento: 7 por time, espalhados (≥ 1,6 m) e alcançáveis a partir da base.
function spawnsAround(base, team, facing) {
  const origin = nodeNear(...base);
  const seen = new Set([nodeKey(...origin)]), queue = [origin], spots = [];
  while (queue.length) {
    const n = queue.shift();
    if (Math.hypot(n[0] - origin[0], n[1] - origin[1]) > 40) continue;
    spots.push(n);
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
      const i = n[0] + a, k = n[1] + c, j = stepTo(i, k, n[2]); if (j < 0) continue;
      const key = nodeKey(i, k, j); if (seen.has(key)) continue; seen.add(key); queue.push([i, k, j]);
    }
  }
  // Longe de paredes: o jogador nasce com folga para girar.
  // Piso plano sob o corpo inteiro (nada de nascer na quina de um degrau).
  const flat = (n) => { for (let a = -BODY - 1; a <= BODY + 1; a++) for (let c = -BODY - 1; c <= BODY + 1; c++) if (stepTo(n[0] + a, n[1] + c, n[2]) !== n[2]) return false; return true; };
  const open = spots.filter((n) => flat(n) && [[-3, 0], [3, 0], [0, -3], [0, 3]].every(([a, c]) => stepTo(n[0] + a, n[1] + c, n[2]) >= 0));
  const chosen = [];
  for (const n of open.sort((p, q) => Math.hypot(p[0] - origin[0], p[1] - origin[1]) - Math.hypot(q[0] - origin[0], q[1] - origin[1]))) {
    if (chosen.every((m) => Math.hypot(m[0] - n[0], m[1] - n[1]) >= 8)) chosen.push(n);
    if (chosen.length === 7) break;
  }
  return chosen.map((n) => { const p = toMeters(n); return { ...p, yaw: +Math.atan2(-(facing.x - p.x), -(facing.z - p.z)).toFixed(2), team }; });
}
const center = { x: 0, z: 0 };
const spawns = [...spawnsAround(TR_BASE, "tr", center), ...spawnsAround(CT_BASE, "ct", center)];

// ---------- módulo TypeScript ----------
const halfSize = +(Math.max(NX, NZ) * R / 2 * UNIT).toFixed(2);
const flat = boxes.map((b) => b.join(",")).join(",");
fs.mkdirSync(path.dirname(OUT_TS), { recursive: true });
fs.writeFileSync(OUT_TS, `// Gerado por scripts/games/fps/assets/build-map-mirante.mjs a partir de
// docs/referencias/mapa/Map1/3d-model.fbx. Não edite à mão: rode o script de novo.
import type { FpsBox, FpsMap } from "../map.js";

/** Voxels de ${R} u (${(R * UNIT).toFixed(4)} m) fundidos em caixas: [i, j, k, largura, altura, profundidade, tipo]. Tipo 2 = parede invisível. */
const R = ${(R * UNIT).toFixed(4)}, X0 = ${((X0 - CX) * UNIT).toFixed(4)}, Z0 = ${((Z0 - CZ) * UNIT).toFixed(4)};
const CELLS = [${flat}];

function decode(): FpsBox[] {
  const boxes: FpsBox[] = [];
  for (let n = 0; n < CELLS.length; n += 7) {
    const [i, j, k, w, h, d, type] = CELLS.slice(n, n + 7);
    boxes.push({ x: X0 + (i + w / 2) * R, y: j * R, z: Z0 + (k + d / 2) * R, width: w * R, height: h * R, depth: d * R, material: type === 2 ? "clip" : "stone" });
  }
  return boxes;
}

/**
 * Mirante — mapa low-poly em vários níveis: praça alta com árvores, ruas baixas, escadas e
 * prédios. TR nasce ao norte, CT a sudoeste. O visual é a malha original (client/public/models/fps/mirante.glb);
 * a colisão é a voxelização dela.
 */
export const miranteMap: FpsMap = {
  id: "mirante",
  name: "Mirante",
  halfSize: ${halfSize},
  model: "/models/fps/mirante.glb",
  boxes: decode(),
  spawns: ${JSON.stringify(spawns)},
  waypoints: ${JSON.stringify(waypoints)},
};
`);

// ---------- GLB visual ----------
const byKind = new Map();
for (const t of triangles) { if (!byKind.has(t.kind)) byKind.set(t.kind, []); byKind.get(t.kind).push(t); }
const glb = createGlb();
const COLORS = { floor: [0.86, 0.78, 0.64], wall: [0.93, 0.88, 0.8], prop: [0.78, 0.62, 0.43], wood: [0.62, 0.4, 0.25], trunk: [0.42, 0.3, 0.2], leaves: [0.36, 0.55, 0.26], metal: [0.3, 0.3, 0.32] };
for (const [kind, list] of byKind) {
  const positions = new Float32Array(list.length * 9), normals = new Float32Array(list.length * 9), uvs = new Float32Array(list.length * 6);
  list.forEach((t, n) => {
    const axis = Math.abs(t.normal[1]) >= Math.max(Math.abs(t.normal[0]), Math.abs(t.normal[2])) ? 1 : Math.abs(t.normal[0]) > Math.abs(t.normal[2]) ? 0 : 2;
    [t.a, t.b, t.c].forEach((p, m) => {
      const x = (p[0] - CX) * UNIT, y = p[1] * UNIT, z = (p[2] - CZ) * UNIT;
      positions.set([x, y, z], n * 9 + m * 3); normals.set(t.normal, n * 9 + m * 3);
      // Projeção de caixa em metros: o cliente escala a textura pelo tamanho da repetição.
      uvs.set(axis === 1 ? [x, z] : axis === 0 ? [z, y] : [x, y], n * 6 + m * 2);
    });
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(Array.from({ length: list.length * 3 }, (_, i) => i));
  const color = kind.startsWith("accent:") ? new THREE.Color("#" + kind.slice(7)).toArray() : COLORS[kind];
  const material = glb.addMaterial({ name: kind, pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0, roughnessFactor: 0.95 }, ...(kind === "leaves" ? { doubleSided: true } : {}) });
  glb.addMesh(kind, geometry, material);
}
fs.writeFileSync(OUT_GLB, glb.toBuffer("mirante", { spawns: spawns.length }));

console.log(`Mirante: ${boxes.length} caixas, ${spawns.length} surgimentos, ${waypoints.length} waypoints, meia largura ${halfSize} m`);
console.log(`  ${path.relative(root, OUT_TS)}, ${path.relative(root, OUT_GLB)} (${(fs.statSync(OUT_GLB).size / 1024).toFixed(0)} KB)`);
console.log(`  tipos visuais: ${[...byKind].map(([k, l]) => `${k} ${l.length}`).join(", ")}`);
