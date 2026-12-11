import type { FpsBox } from "../../../../../games/fps/shared/map";

export type Vec3 = [number, number, number];
/** Caixa sólida em coordenadas de mundo (mínimo e máximo por eixo). */
export type Solid = { min: Vec3; max: Vec3 };

export const boxSolid = (box: FpsBox): Solid => ({
  min: [box.x - box.width / 2, box.y, box.z - box.depth / 2],
  max: [box.x + box.width / 2, box.y + box.height, box.z + box.depth / 2],
});

const CELL = 2;
const key = (ix: number, iz: number) => (ix + 4096) * 8192 + iz + 4096;

/** Direções de amostragem da oclusão, em (tangente, bitangente, normal), com peso por anel. */
const SAMPLES: { t: number; b: number; n: number; r: number; w: number }[] = [];
for (const [r, w] of [[0.3, 1], [0.75, 0.6]] as const) {
  for (let i = 0; i < 8; i++) {
    const angle = (i + (r > 0.5 ? 0.5 : 0)) / 8 * Math.PI * 2;
    const length = Math.hypot(1, 0.55);
    SAMPLES.push({ t: Math.cos(angle) / length, b: Math.sin(angle) / length, n: 0.55 / length, r, w });
  }
  SAMPLES.push({ t: 0, b: 0, n: 1, r, w: w * 0.5 });
}
const TOTAL_WEIGHT = SAMPLES.reduce((sum, sample) => sum + sample.w, 0);

/**
 * Grade espacial das caixas do mapa para perguntar "este ponto é sólido?" rápido. O chão (y < 0)
 * conta como sólido. Serve para a oclusão ambiente assada nos vértices: um vértice no pé de uma
 * parede ou num canto tem parte da vizinhança dentro de algo sólido e fica mais escuro.
 */
export class Occupancy {
  private readonly cells = new Map<number, Solid[]>();

  constructor(solids: Solid[]) {
    for (const solid of solids) {
      for (let ix = Math.floor(solid.min[0] / CELL); ix <= Math.floor(solid.max[0] / CELL); ix++) {
        for (let iz = Math.floor(solid.min[2] / CELL); iz <= Math.floor(solid.max[2] / CELL); iz++) {
          const k = key(ix, iz);
          const list = this.cells.get(k);
          if (list) list.push(solid); else this.cells.set(k, [solid]);
        }
      }
    }
  }

  solid(x: number, y: number, z: number): boolean {
    if (y < 0) return true;
    const list = this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    for (const s of list) {
      if (x > s.min[0] && x < s.max[0] && y > s.min[1] && y < s.max[1] && z > s.min[2] && z < s.max[2]) return true;
    }
    return false;
  }

  /**
   * Fator de luz ambiente de 0 a 1 para um ponto `p` da superfície com normal `n` (unitária).
   * `lift` afasta a origem da superfície (para malhas cuja colisão é mais grossa que o visual).
   */
  occlusion(p: Vec3, n: Vec3, strength = 1.15, lift = 0.04): number {
    // Base tangente qualquer, perpendicular à normal.
    const up: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let t: Vec3 = [n[1] * up[2] - n[2] * up[1], n[2] * up[0] - n[0] * up[2], n[0] * up[1] - n[1] * up[0]];
    const tl = Math.hypot(...t); t = [t[0] / tl, t[1] / tl, t[2] / tl];
    const b: Vec3 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    const ox = p[0] + n[0] * lift, oy = p[1] + n[1] * lift, oz = p[2] + n[2] * lift;
    let blocked = 0;
    for (const s of SAMPLES) {
      const dx = (t[0] * s.t + b[0] * s.b + n[0] * s.n) * s.r;
      const dy = (t[1] * s.t + b[1] * s.b + n[1] * s.n) * s.r;
      const dz = (t[2] * s.t + b[2] * s.b + n[2] * s.n) * s.r;
      if (this.solid(ox + dx, oy + dy, oz + dz)) blocked += s.w;
    }
    return Math.max(0.3, 1 - strength * blocked / TOTAL_WEIGHT);
  }
}
