import type { FpsBody } from "./movement.js";
import type { FpsAmmoState, FpsRosterEntry, FpsSnapshot, FpsSnapshotPlayer } from "./types.js";
import { FPS_DEFAULT_LOADOUT, FPS_WEAPONS } from "./weapons.js";

/**
 * Fixtures do protocolo FPS, usadas só pelos testes. Ficam centralizadas aqui para que
 * um campo novo no snapshot precise de um ajuste, e não de um em cada arquivo de teste.
 */
export const fullAmmo = (): FpsAmmoState =>
  Object.fromEntries(Object.values(FPS_WEAPONS).map((weapon) => [weapon.id, { magazine: weapon.magazine, reserve: weapon.reserve }])) as FpsAmmoState;

export const snapshotPlayer = (overrides: Partial<FpsSnapshotPlayer> = {}): FpsSnapshotPlayer => ({
  id: "p", connected: true,
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, crouched: false, grounded: true, walking: false,
  health: 100, armor: 100, alive: true, protectedUntil: 0, weapon: "ak47",
  ...overrides,
});

export const rosterEntry = (overrides: Partial<FpsRosterEntry> = {}): FpsRosterEntry => ({
  id: "p", name: "Teste", color: "#fff", team: "ct", connected: true, kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0,
  ...overrides,
});

export const snapshotOf = (body: FpsBody, lastSeq: number, tick: number, players: FpsSnapshotPlayer[]): FpsSnapshot => ({
  tick, at: tick * 50,
  self: { body, lastSeq, duck: 0 },
  events: [],
  combat: {
    health: 100, armor: 100, helmet: true, alive: true, protectedUntil: 0,
    weapon: "ak47", weaponAck: 0, fireAck: 0, ammo: fullAmmo(), shotIndex: 0, scopeLevel: 0,
    loadout: { ...FPS_DEFAULT_LOADOUT }, equipped: { ...FPS_DEFAULT_LOADOUT }, reloadUntil: 0, deployUntil: 0, nextFireAt: 0, respawnAt: 0, deaths: 0, kills: 0,
  },
  players,
});
