import { FPS_PHYSICS } from "./movement.js";
import { FPS_WEAPONS, type FpsWeaponId } from "./weapons.js";

/**
 * Padrões de recuo fixos e memorizáveis, como no Counter-Strike: cada entrada é o
 * deslocamento da mira no tiro daquele índice, em passos da tabela, multiplicados por
 * `recoilScale` da arma. Os valores são absolutos (não incrementais), então o traçado
 * do spray é exatamente a sequência abaixo — treinar o AK significa aprender esta curva.
 *
 * Primeiro par é sempre [0, 0]: o primeiro tiro sai onde a mira está.
 */
const AK47_PATTERN: [number, number][] = [
  [0, 0], [0, 1], [0.1, 2.1], [0.1, 3.2], [-0.1, 4.2], [-0.4, 5.1], [-0.9, 5.9], [-1.5, 6.6],
  [-2.1, 7.2], [-2.5, 7.7], [-2.7, 8.1], [-2.5, 8.5], [-1.9, 8.8], [-1.1, 9.1], [-0.1, 9.3],
  [0.8, 9.5], [1.7, 9.7], [2.4, 9.9], [2.8, 10], [2.9, 10.2], [2.6, 10.3], [2, 10.4],
  [1.2, 10.5], [0.3, 10.6], [-0.6, 10.7], [-1.4, 10.8], [-2, 10.9], [-2.4, 11], [-2.5, 11], [-2.3, 11.1],
];

const M4A1_PATTERN: [number, number][] = [
  [0, 0], [0, 0.9], [0.1, 1.8], [0.2, 2.6], [0.2, 3.4], [0, 4.1], [-0.3, 4.7], [-0.7, 5.3],
  [-1.1, 5.8], [-1.4, 6.2], [-1.5, 6.6], [-1.4, 6.9], [-1, 7.2], [-0.5, 7.5], [0.1, 7.7],
  [0.7, 7.9], [1.2, 8.1], [1.6, 8.3], [1.8, 8.4], [1.8, 8.6], [1.6, 8.7], [1.2, 8.8],
  [0.7, 8.9], [0.1, 9], [-0.5, 9.1], [-1, 9.2], [-1.4, 9.3], [-1.6, 9.3], [-1.7, 9.4], [-1.6, 9.5],
];

const MP5_PATTERN: [number, number][] = [
  [0, 0], [0.1, 0.7], [0.1, 1.4], [0, 2], [-0.2, 2.5], [-0.4, 3], [-0.6, 3.4], [-0.8, 3.8],
  [-0.9, 4.1], [-0.9, 4.4], [-0.7, 4.7], [-0.4, 4.9], [0, 5.1], [0.4, 5.3], [0.7, 5.5],
  [0.9, 5.6], [1, 5.8], [0.9, 5.9], [0.7, 6], [0.4, 6.1], [0, 6.2], [-0.4, 6.3],
  [-0.7, 6.4], [-0.9, 6.5], [-1, 6.5], [-0.9, 6.6], [-0.6, 6.7], [-0.3, 6.7], [0.1, 6.8], [0.4, 6.8],
];

/** Armas de tiro único: o coice cresce se o jogador insistir em atirar rápido. */
const kickPattern = (shots: number, rise: number, sway: number): [number, number][] =>
  Array.from({ length: shots }, (_, index) => [index === 0 ? 0 : (index % 2 ? 1 : -1) * sway * Math.min(1, index / 3), index === 0 ? 0 : rise * Math.sqrt(index)] as [number, number]);

export const RECOIL_PATTERNS: Record<FpsWeaponId, [number, number][]> = {
  ak47: AK47_PATTERN,
  m4a1: M4A1_PATTERN,
  mp5: MP5_PATTERN,
  awp: [[0, 0], [0, 1]],
  deagle: kickPattern(8, 1.6, 0.5),
  glock: kickPattern(20, 1, 0.6),
  usp: kickPattern(12, 1.1, 0.4),
  knife: [[0, 0]],
};

/** Multiplicador do cone com o jogador no ar: a precisão vira loteria, como no 1.6. */
export const AIR_SPREAD_MULTIPLIER = 4;

export type FpsRecoilState = { shotIndex: number; lastShotAt: number };
export type FpsAimState = { speed: number; grounded: boolean; crouched: boolean; shotIndex: number };

/** Índice do próximo tiro, já considerando a recuperação por tempo sem atirar. */
export function nextShotIndex(weaponId: FpsWeaponId, state: FpsRecoilState, at: number): number {
  const weapon = FPS_WEAPONS[weaponId];
  if (!state.lastShotAt || at - state.lastShotAt > weapon.recoilRecoverMs) return 0;
  return state.shotIndex + 1;
}

/** Deslocamento da mira no tiro de índice `shotIndex`, em radianos. */
export function recoilAt(weaponId: FpsWeaponId, shotIndex: number): { yaw: number; pitch: number } {
  const pattern = RECOIL_PATTERNS[weaponId];
  const scale = FPS_WEAPONS[weaponId].recoilScale;
  const entry = pattern[Math.min(Math.max(0, Math.floor(shotIndex)), pattern.length - 1)];
  return { yaw: entry[0] * scale, pitch: entry[1] * scale };
}

/**
 * Raio do cone de imprecisão, em radianos. Reproduz as regras do CS: pare para atirar,
 * agachar ajuda, pular arruina, e o spray degrada a cada tiro.
 */
export function inaccuracy(weaponId: FpsWeaponId, state: FpsAimState): number {
  const weapon = FPS_WEAPONS[weaponId];
  const moving = Math.min(1, Math.max(0, state.speed) / FPS_PHYSICS.maxSpeed);
  let cone = weapon.baseSpread + weapon.moveSpread * moving + weapon.spreadPerShot * Math.max(0, state.shotIndex);
  if (!state.grounded) return (cone + weapon.moveSpread) * AIR_SPREAD_MULTIPLIER;
  if (state.crouched && state.speed < 0.5) cone *= weapon.crouchFactor;
  return cone;
}

const hash32 = (text: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash >>> 0;
};

const unitFrom = (seed: number): number => {
  let value = seed || 1;
  value ^= value << 13; value >>>= 0;
  value ^= value >>> 17;
  value ^= value << 5; value >>>= 0;
  return value / 0x1_0000_0000;
};

/**
 * Desvio dentro do cone. É semeado por jogador, tiro e projétil em vez de aleatório
 * para o resultado ser reproduzível em teste e idêntico nos dois lados da rede.
 */
export function spreadOffset(seed: string, shotIndex: number, pellet: number, cone: number): { yaw: number; pitch: number } {
  if (cone <= 0) return { yaw: 0, pitch: 0 };
  const key = `${seed}:${shotIndex}:${pellet}`;
  const angle = unitFrom(hash32(`${key}:a`)) * Math.PI * 2;
  const radius = Math.sqrt(unitFrom(hash32(`${key}:b`))) * cone;
  return { yaw: Math.cos(angle) * radius, pitch: Math.sin(angle) * radius };
}
