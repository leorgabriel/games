import { ACTIVE_MAP, type FpsMap, type FpsSpawn, type FpsTeam } from "../shared/map.js";
import { eyeHeight, raycastPlayer, slabDistance, HIT_MULTIPLIERS, type FpsHitRegion } from "../shared/hitboxes.js";
import { boxesAlongSegment } from "../shared/mapIndex.js";
import { FPS_MAX_PITCH, horizontalSpeed, initialBody, stepBody, type FpsBody } from "../shared/movement.js";
import { inaccuracy, nextShotIndex, recoilAt, spreadOffset } from "../shared/recoil.js";
import type { FpsAmmoState, FpsCombatEvent, FpsCombatAction, FpsInputPacket, FpsPlayer, FpsSnapshot } from "../shared/types.js";
import { applyArmor, FPS_ARMOR, FPS_DEFAULT_LOADOUT, FPS_WEAPONS, loadoutWeapons, normalizeLoadout, type FpsLoadout, type FpsWeaponId } from "../shared/weapons.js";

/** Folga sobre o limite do cliente para arredondamentos na rede. */
const PITCH_LIMIT = FPS_MAX_PITCH + .01;

export type FpsHistorySample = { at: number; x: number; y: number; z: number; yaw: number; crouched: boolean };

export type FpsActor = {
  id: string;
  body: FpsBody;
  yaw: number;
  pitch: number;
  lastSeq: number;
  lastReceivedSeq: number;
  queue: FpsInputPacket[];
  rateWindowAt: number;
  rateCount: number;
  walking: boolean;
  health: number; armor: number; helmet: boolean;
  alive: boolean; deaths: number; kills: number; headshots: number; shots: number; hits: number; protectedUntil: number;
  weapon: FpsWeaponId; ammo: FpsAmmoState; loadout: FpsLoadout;
  /** Estado do padrão de recuo: índice do tiro no spray e quando foi o último. */
  shotIndex: number; lastShotAt: number;
  scopeLevel: number;
  reloadUntil: number;
  history: FpsHistorySample[];
  team: FpsTeam;
  event?: FpsCombatEvent; eventId: number; lastCombatSeq: number;
};
/** O mundo carrega o mapa da sala: colisão, linhas de tiro e renascimentos usam este. */
export type FpsWorld = { tick: number; actors: Map<string, FpsActor>; map: FpsMap };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Munição cheia só das armas que o jogador carrega; o resto fica zerado. */
function freshAmmo(loadout: FpsLoadout): FpsAmmoState {
  const carried = new Set(loadoutWeapons(loadout));
  const entries = Object.values(FPS_WEAPONS).map((weapon) => [weapon.id,
    carried.has(weapon.id) ? { magazine: weapon.magazine, reserve: weapon.reserve } : { magazine: 0, reserve: 0 }] as const);
  return Object.fromEntries(entries) as FpsAmmoState;
}

/** Pontos do time do jogador; um mapa sem pontos daquele time usa todos. */
export const teamSpawns = (map: FpsMap, team: FpsTeam) => { const own = map.spawns.filter((spawn) => spawn.team === team); return own.length ? own : map.spawns; };

/** Renasce no lado do próprio time, no ponto mais longe dos inimigos vivos. */
export function chooseFpsSpawn(world: FpsWorld, actor: FpsActor): FpsSpawn {
  const opponents = [...world.actors.values()].filter((other) => other !== actor && other.alive && other.team !== actor.team);
  return teamSpawns(world.map, actor.team).map((spawn) => ({ spawn, nearest: opponents.length ? Math.min(...opponents.map((other) => Math.hypot(spawn.x - other.body.x, spawn.z - other.body.z))) : Infinity }))
    .sort((a, b) => b.nearest - a.nearest)[0].spawn;
}

export function createFpsWorld(players: FpsPlayer[], map: FpsMap = ACTIVE_MAP): FpsWorld {
  const placed: Record<FpsTeam, number> = { ct: 0, tr: 0 };
  return { tick: 0, map, actors: new Map(players.map((player) => {
    const team: FpsTeam = player.team ?? "tr";
    const spots = teamSpawns(map, team);
    const spawn = spots[placed[team]++ % spots.length];
    const loadout = { ...FPS_DEFAULT_LOADOUT };
    return [player.id, { id: player.id, body: initialBody(spawn.x, spawn.z, spawn.y), yaw: spawn.yaw, pitch: 0, lastSeq: 0, lastReceivedSeq: 0,
      queue: [], rateWindowAt: 0, rateCount: 0, walking: false,
      health: 100, armor: FPS_ARMOR.full, helmet: FPS_ARMOR.helmet,
      alive: true, deaths: 0, kills: 0, headshots: 0, shots: 0, hits: 0, protectedUntil: 0,
      weapon: loadout.primary, ammo: freshAmmo(loadout), loadout,
      shotIndex: 0, lastShotAt: 0, scopeLevel: 0, reloadUntil: 0, history: [], team, eventId: 0, lastCombatSeq: 0 } satisfies FpsActor];
  })) };
}

export function resetFpsActorInput(actor: FpsActor): void {
  actor.queue.length = 0;
  actor.lastReceivedSeq = 0;
  actor.lastSeq = 0;
  actor.rateWindowAt = 0;
  actor.rateCount = 0;
}

export function queueFpsInput(actor: FpsActor, value: unknown, now = Date.now()): boolean {
  if (!value || typeof value !== "object") return false;
  const packet = value as Partial<FpsInputPacket>;
  const input = packet.input;
  if (!Number.isSafeInteger(packet.seq) || packet.seq! < 1 || packet.seq! <= actor.lastReceivedSeq || packet.seq! > 2_000_000_000) return false;
  if (!input || !Number.isFinite(input.forward) || Math.abs(input.forward) > 1 || !Number.isFinite(input.right) || Math.abs(input.right) > 1 ||
      !Number.isFinite(input.yaw) || Math.abs(input.yaw) > Math.PI + .01 || !Number.isFinite(packet.pitch) || Math.abs(packet.pitch!) > PITCH_LIMIT ||
      typeof input.jump !== "boolean" || typeof input.crouch !== "boolean" || typeof input.walk !== "boolean") return false;
  if (now - actor.rateWindowAt >= 1000) { actor.rateWindowAt = now; actor.rateCount = 0; }
  if (++actor.rateCount > 90 || actor.queue.length >= 30) return false;
  actor.queue.push({ seq: packet.seq!, input: { forward: input.forward, right: input.right, yaw: input.yaw,
    jump: input.jump, crouch: input.crouch, walk: input.walk }, pitch: packet.pitch! });
  actor.lastReceivedSeq = packet.seq!;
  return true;
}

export function advanceFpsWorld(world: FpsWorld, players: FpsPlayer[]): void {
  world.tick++;
  for (const player of players) {
    if (!player.connected) continue;
    const actor = world.actors.get(player.id);
    if (actor && !actor.alive) { actor.queue.length = 0; continue; }
    const packet = actor?.queue.shift();
    if (!actor || !packet) continue;
    actor.body = stepBody(actor.body, packet.input, world.map);
    if (actor.protectedUntil && (Math.abs(packet.input.forward) + Math.abs(packet.input.right) > 0)) actor.protectedUntil = 0;
    actor.yaw = packet.input.yaw;
    actor.pitch = packet.pitch;
    actor.walking = packet.input.walk;
    actor.lastSeq = packet.seq;
  }
  const now = Date.now();
  for (const actor of world.actors.values()) {
    actor.history.push({ at: now, x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, crouched: actor.body.crouched });
    while (actor.history.length > 16 || (actor.history.length > 2 && now - actor.history[0].at > 250)) actor.history.shift();
    if (actor.reloadUntil && now >= actor.reloadUntil) finishReload(actor);
  }
}

function finishReload(actor: FpsActor) {
  const weapon = FPS_WEAPONS[actor.weapon]; const ammo = actor.ammo[actor.weapon];
  const count = Math.min(weapon.magazine - ammo.magazine, ammo.reserve);
  ammo.magazine += count; ammo.reserve -= count; actor.reloadUntil = 0;
}

export function respawnFpsActor(world: FpsWorld, actor: FpsActor, at = Date.now()): void {
  const spawn = chooseFpsSpawn(world, actor);
  actor.body = initialBody(spawn.x, spawn.z, spawn.y);
  actor.yaw = spawn.yaw; actor.pitch = 0;
  actor.queue.length = 0;
  actor.health = 100;
  actor.armor = FPS_ARMOR.full;
  actor.helmet = FPS_ARMOR.helmet;
  actor.alive = true;
  actor.protectedUntil = at + 2000;
  actor.ammo = freshAmmo(actor.loadout);
  actor.weapon = actor.loadout.primary;
  actor.shotIndex = 0; actor.lastShotAt = 0; actor.reloadUntil = 0; actor.scopeLevel = 0;
  actor.event = { id: ++actor.eventId, type: "respawn", actorId: actor.id, at };
}

/** A posição do alvo no instante em que o atirador o viu (compensação de latência). */
function sampleAt(actor: FpsActor, at: number): FpsHistorySample {
  for (let index = actor.history.length - 1; index >= 0; index--) if (actor.history[index].at <= at) return actor.history[index];
  return actor.history[0] ?? { at, x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, crouched: actor.body.crouched };
}

/** O atacante está às costas do alvo? Usado pela execução da faca. */
function isBehind(attacker: { x: number; z: number }, target: FpsHistorySample): boolean {
  const forwardX = -Math.sin(target.yaw), forwardZ = -Math.cos(target.yaw);
  const dx = attacker.x - target.x, dz = attacker.z - target.z;
  const length = Math.hypot(dx, dz) || 1;
  return (forwardX * dx + forwardZ * dz) / length < -0.3;
}

export function combatAction(world: FpsWorld, players: FpsPlayer[], actorId: string, action: FpsCombatAction, at = Date.now()): boolean {
  const actor = world.actors.get(actorId);
  if (!actor) return false;

  // O loadout pode ser escolhido morto (tela de renascimento) e passa a valer na próxima vida.
  if (action.type === "loadout") {
    actor.loadout = normalizeLoadout(action);
    if (!actor.alive) return true;
    actor.ammo = freshAmmo(actor.loadout);
    actor.weapon = actor.loadout.primary;
    actor.reloadUntil = 0; actor.scopeLevel = 0; actor.shotIndex = 0; actor.lastShotAt = 0;
    return true;
  }
  if (!actor.alive) return false;

  if (action.type === "weapon") {
    if (!loadoutWeapons(actor.loadout).includes(action.weapon)) return false;
    actor.weapon = action.weapon; actor.reloadUntil = 0; actor.scopeLevel = 0;
    actor.shotIndex = 0; actor.lastShotAt = 0;
    return true;
  }
  if (action.type === "scope") {
    const zoom = FPS_WEAPONS[actor.weapon].zoom;
    if (!zoom || !Number.isFinite(action.level)) return false;
    actor.scopeLevel = clamp(Math.floor(action.level), 0, zoom.length);
    return true;
  }
  if (action.type === "reload") {
    const weapon = FPS_WEAPONS[actor.weapon]; const ammo = actor.ammo[actor.weapon];
    if (!weapon.magazine || actor.reloadUntil || ammo.magazine >= weapon.magazine || ammo.reserve <= 0) return false;
    actor.reloadUntil = at + weapon.reloadMs;
    actor.scopeLevel = 0;
    actor.event = { id: ++actor.eventId, type: "reload", actorId, weapon: actor.weapon, at };
    return true;
  }

  if (!Number.isSafeInteger(action.seq) || !Number.isFinite(action.yaw) || !Number.isFinite(action.pitch) || Math.abs(action.pitch) > PITCH_LIMIT || !Number.isFinite(action.shotAt)) return false;
  if (action.seq <= actor.lastCombatSeq || action.seq > actor.lastCombatSeq + 1000) return false;
  actor.lastCombatSeq = action.seq;

  const weapon = FPS_WEAPONS[actor.weapon];
  const melee = actor.weapon === "knife";
  const heavy = melee && !!action.heavy;
  const cadence = heavy ? weapon.heavyFireMs ?? weapon.fireMs : weapon.fireMs;
  // lastShotAt em 0 quer dizer que ainda não atirou nesta vida; sem isso, uma arma de
  // cadência lenta ficaria travada logo após renascer.
  if (actor.reloadUntil || (actor.lastShotAt && at - actor.lastShotAt < cadence)) return false;
  const ammo = actor.ammo[actor.weapon];
  if (!melee && ammo.magazine <= 0) return false;
  if (!melee) ammo.magazine--;

  const shotIndex = nextShotIndex(actor.weapon, actor, at);
  actor.shotIndex = shotIndex;
  actor.lastShotAt = at;
  actor.shots++;
  actor.protectedUntil = 0;
  actor.event = { id: ++actor.eventId, type: melee ? "knife" : "shot", actorId, weapon: actor.weapon, at };

  const recoil = recoilAt(actor.weapon, shotIndex);
  const cone = inaccuracy(actor.weapon, { speed: horizontalSpeed(actor.body), grounded: actor.body.grounded, crouched: actor.body.crouched, shotIndex });
  const origin = { x: actor.body.x, y: actor.body.y + eyeHeight(actor.body.crouched), z: actor.body.z };
  const targetAt = Math.max(at - 200, Math.min(at, action.shotAt));
  let hitAnything = false;

  for (let pellet = 0; pellet < weapon.pellets; pellet++) {
    const spread = spreadOffset(actorId, shotIndex, pellet, cone);
    const yaw = action.yaw + recoil.yaw + spread.yaw;
    const pitch = clamp(action.pitch + recoil.pitch + spread.pitch, -PITCH_LIMIT, PITCH_LIMIT);
    const direction = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };

    let closest = weapon.range;
    const along = boxesAlongSegment(world.map, origin.x, origin.z, origin.x + direction.x * weapon.range, origin.z + direction.z * weapon.range);
    for (const box of along) {
      const distance = slabDistance(origin, direction, { x: box.x, y: box.y + box.height / 2, z: box.z },
        { x: box.width / 2, y: box.height / 2, z: box.depth / 2 }, weapon.range);
      if (distance < closest) closest = distance;
    }

    let target: FpsActor | undefined;
    let region: FpsHitRegion = "chest";
    let targetSample: FpsHistorySample | undefined;
    for (const other of world.actors.values()) {
      // Sem fogo amigo: a bala atravessa os companheiros de time.
      if (other === actor || !other.alive || other.team === actor.team) continue;
      const sample = sampleAt(other, targetAt);
      const hit = raycastPlayer(origin, direction, { x: sample.x, y: sample.y, z: sample.z, yaw: sample.yaw, crouched: sample.crouched }, weapon.range);
      if (!hit || hit.distance >= closest) continue;
      closest = hit.distance; target = other; region = hit.region; targetSample = sample;
    }
    if (!target || !targetSample) continue;
    // A proteção de respawn é do alvo; ela cai sozinha quando o protegido se move ou atira.
    if (at < target.protectedUntil) continue;

    hitAnything = true;
    const behind = melee && isBehind(origin, targetSample);
    const base = melee
      ? heavy ? (behind ? weapon.heavyDamage ?? 180 : 65) : weapon.damage * (behind ? 2 : 1)
      : weapon.damage * HIT_MULTIPLIERS[region];
    const isHead = region === "head" && !melee;
    const effect = applyArmor(base, weapon, target.armor, target.helmet, isHead);
    target.armor = Math.max(0, target.armor - effect.armor);
    const damage = Math.max(1, Math.round(effect.health));
    target.health = Math.max(0, target.health - damage);

    const shared = { actorId, targetId: target.id, damage, region: melee ? ("chest" as FpsHitRegion) : region, weapon: actor.weapon, at };
    const kind = isHead ? "headshot" as const : "hit" as const;
    target.event = { id: ++target.eventId, type: kind, ...shared };
    actor.event = { id: ++actor.eventId, type: kind, ...shared };
    if (isHead) actor.headshots++;

    if (target.health <= 0) {
      target.alive = false; target.deaths++; actor.kills++;
      target.event = { id: ++target.eventId, type: "death", ...shared };
      actor.event = { id: ++actor.eventId, type: "kill", ...shared };
      const victim = target;
      const timer = setTimeout(() => respawnFpsActor(world, victim), 3000);
      timer.unref?.();
    }
  }
  if (hitAnything) actor.hits++;
  return true;
}

export function fpsSnapshot(world: FpsWorld, players: FpsPlayer[], selfId: string, at = Date.now()): FpsSnapshot | null {
  const self = world.actors.get(selfId);
  if (!self) return null;
  return {
    tick: world.tick, at,
    self: { body: { ...self.body }, lastSeq: self.lastSeq },
    combat: { health: self.health, armor: self.armor, helmet: self.helmet, alive: self.alive, protectedUntil: self.protectedUntil,
      weapon: self.weapon, ammo: self.ammo, shotIndex: self.shotIndex, scopeLevel: self.scopeLevel, loadout: self.loadout,
      reloadUntil: self.reloadUntil, deaths: self.deaths, kills: self.kills, event: self.event },
    players: players.flatMap((player) => {
      const actor = world.actors.get(player.id);
      return actor ? [{ id: player.id, name: player.name, color: player.color, team: actor.team, isBot: player.isBot, connected: player.connected,
        x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, pitch: actor.pitch,
        crouched: actor.body.crouched, walking: actor.walking,
        health: actor.health, armor: actor.armor, alive: actor.alive, protectedUntil: actor.protectedUntil,
        kills: actor.kills, deaths: actor.deaths, headshots: actor.headshots, shots: actor.shots, hits: actor.hits,
        weapon: actor.weapon, event: actor.event }] : [];
    }),
  };
}
