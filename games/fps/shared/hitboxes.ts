import { FPS_PHYSICS } from "./movement.js";

export type FpsHitRegion = "head" | "chest" | "stomach" | "arm" | "leg";

/** Multiplicadores de dano por região, como os HITGROUP do Counter-Strike 1.6. */
export const HIT_MULTIPLIERS: Record<FpsHitRegion, number> = { head: 4, chest: 1, stomach: 1.25, arm: 1, leg: 0.75 };

type LocalBox = { region: FpsHitRegion; x: number; y: number; z: number; halfX: number; halfY: number; halfZ: number };

/**
 * Caixas no espaço local do jogador, em metros, medidas com ele de pé e olhando para -Z.
 * Juntas cobrem a altura inteira (0 a 1,83 m) e ficam dentro do raio de colisão.
 * Agachado, tudo é comprimido no eixo Y pela razão entre as alturas.
 */
export const FPS_HITBOXES: LocalBox[] = [
  { region: "head", x: 0, y: 1.7, z: 0, halfX: 0.11, halfY: 0.125, halfZ: 0.11 },
  { region: "chest", x: 0, y: 1.33, z: 0, halfX: 0.23, halfY: 0.245, halfZ: 0.16 },
  { region: "stomach", x: 0, y: 0.98, z: 0, halfX: 0.19, halfY: 0.105, halfZ: 0.145 },
  { region: "arm", x: -0.32, y: 1.28, z: 0, halfX: 0.095, halfY: 0.3, halfZ: 0.11 },
  { region: "arm", x: 0.32, y: 1.28, z: 0, halfX: 0.095, halfY: 0.3, halfZ: 0.11 },
  // As pernas se encostam no centro: um tiro na linha do meio não deve passar entre elas.
  { region: "leg", x: -0.12, y: 0.44, z: 0, halfX: 0.12, halfY: 0.44, halfZ: 0.12 },
  { region: "leg", x: 0.12, y: 0.44, z: 0, halfX: 0.12, halfY: 0.44, halfZ: 0.12 },
];

export type FpsHitPose = { x: number; y: number; z: number; yaw: number; crouched: boolean };
export type Vector3 = { x: number; y: number; z: number };

/** Teste de slab contra uma caixa alinhada aos eixos. Devolve a distância de entrada ou Infinity. */
export function slabDistance(origin: Vector3, direction: Vector3, center: Vector3, half: Vector3, maxDistance: number): number {
  let near = 0;
  let far = maxDistance;
  for (const axis of ["x", "y", "z"] as const) {
    const d = direction[axis];
    const o = origin[axis];
    const low = center[axis] - half[axis];
    const high = center[axis] + half[axis];
    if (Math.abs(d) < 1e-8) { if (o < low || o > high) return Infinity; continue; }
    let enter = (low - o) / d;
    let exit = (high - o) / d;
    if (enter > exit) [enter, exit] = [exit, enter];
    near = Math.max(near, enter);
    far = Math.min(far, exit);
    if (near > far) return Infinity;
  }
  return near >= 0 && near <= maxDistance ? near : Infinity;
}

/**
 * Qual região do jogador o raio acerta primeiro. Em vez de girar as sete caixas, o raio
 * é levado para o espaço local do alvo (translação e rotação de -yaw), onde as caixas
 * voltam a ser alinhadas aos eixos. É exato, barato, e faz acerto de lado e pelas costas
 * corresponder ao que se vê na tela.
 */
export function raycastPlayer(origin: Vector3, direction: Vector3, pose: FpsHitPose, maxDistance: number): { distance: number; region: FpsHitRegion } | null {
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  const dx = origin.x - pose.x;
  const dz = origin.z - pose.z;
  const localOrigin: Vector3 = { x: dx * cos - dz * sin, y: origin.y - pose.y, z: dx * sin + dz * cos };
  const localDirection: Vector3 = { x: direction.x * cos - direction.z * sin, y: direction.y, z: direction.x * sin + direction.z * cos };
  const squash = pose.crouched ? FPS_PHYSICS.crouchingHeight / FPS_PHYSICS.standingHeight : 1;
  let best: { distance: number; region: FpsHitRegion } | null = null;
  for (const box of FPS_HITBOXES) {
    const distance = slabDistance(localOrigin, localDirection,
      { x: box.x, y: box.y * squash, z: box.z },
      { x: box.halfX, y: box.halfY * squash, z: box.halfZ }, maxDistance);
    if (distance === Infinity || (best && distance >= best.distance)) continue;
    best = { distance, region: box.region };
  }
  return best;
}

/** Altura do olho, usada como origem do tiro e do som. */
export const eyeHeight = (crouched: boolean): number => (crouched ? FPS_PHYSICS.eyeCrouching : FPS_PHYSICS.eyeStanding);

/** Altura do centro do peito, usada pela mira dos bots. */
export const chestHeight = (crouched: boolean): number => 1.33 * (crouched ? FPS_PHYSICS.crouchingHeight / FPS_PHYSICS.standingHeight : 1);
