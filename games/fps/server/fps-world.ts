import { ACTIVE_MAP, type FpsMap, type FpsSpawn, type FpsTeam } from "../shared/map.js";
import { raycastPlayer, HIT_MULTIPLIERS, type FpsHitPose, type FpsHitRegion } from "../shared/hitboxes.js";
import { eyeHeight, FPS_MAX_PITCH, FPS_PHYSICS, horizontalSpeed, initialBody, stepBodyInto, stepDuck, type FpsBody, type FpsInput } from "../shared/movement.js";
import { raycastWorld } from "../shared/raycast.js";
import { inaccuracy, nextShotIndex, recoilAt, spreadOffset } from "../shared/recoil.js";
import type {
  FpsAmmoState, FpsCombatAction, FpsEvent, FpsFeedEntry, FpsImpact, FpsInputPacket, FpsMatchStats, FpsPlayer, FpsRosterEntry,
  FpsShotEvent, FpsSnapshot, FpsSnapshotPlayer, FpsTeamScore, FpsVec3,
} from "../shared/types.js";
import { applyArmor, FPS_ARMOR, FPS_DEFAULT_LOADOUT, FPS_WEAPONS, loadoutWeapons, normalizeLoadout, type FpsLoadout, type FpsWeaponId } from "../shared/weapons.js";
import { FPS_TICK_MS, fpsNow } from "./fps-clock.js";

/** Folga sobre o limite do cliente para arredondamentos na rede. */
const PITCH_LIMIT = FPS_MAX_PITCH + .01;
/** Entradas atrasadas processadas num tick, no máximo (recuperação depois de um soluço da rede). */
export const FPS_MAX_CATCHUP = 8;
/** Ticks sem entrada tolerados como variação normal da rede antes de simular por conta própria. */
export const FPS_STARVE_GRACE = 2;
/** Depois da tolerância, repete a última entrada (sem pulo) por no máximo isto; então fica parado. */
const STARVE_REPEAT = 15;
const MAX_QUEUE = 60;
/** Janela da compensação de latência: o servidor rebobina os alvos até este tanto. */
export const FPS_HISTORY_MS = 400;
export const FPS_RESPAWN_MS = 3000;
const PROTECTION_MS = 2000;
const FEED_SIZE = 6;
/** Distância de um inimigo abaixo da qual um ponto de renascimento é evitado. */
const SAFE_SPAWN_DISTANCE = 10;

export type FpsHistorySample = { at: number; x: number; y: number; z: number; yaw: number; crouched: boolean };

export type FpsActor = {
  id: string;
  body: FpsBody;
  /** Agachamento suavizado (0..1), o mesmo do cliente: decide a altura do olho no tiro. */
  duck: number;
  yaw: number;
  pitch: number;
  lastSeq: number;
  lastReceivedSeq: number;
  queue: FpsInputPacket[];
  /** Última entrada aplicada e quantos ticks seguidos ficou sem entrada. */
  lastInput: FpsInput | null; starvedTicks: number;
  rateWindowAt: number;
  rateCount: number;
  walking: boolean;
  health: number; armor: number; helmet: boolean;
  alive: boolean; deaths: number; kills: number; headshots: number; shots: number; hits: number; protectedUntil: number;
  weapon: FpsWeaponId; ammo: FpsAmmoState;
  /** `loadout` é a escolha para a próxima vida; `equipped`, o que está na mão nesta. */
  loadout: FpsLoadout; equipped: FpsLoadout;
  /** Estado do padrão de recuo: índice do tiro no spray e quando foi o último. */
  shotIndex: number; lastShotAt: number;
  /** Cadência: próximo instante permitido (não zera ao trocar de arma) e fim do saque. */
  nextFireAt: number; deployUntil: number;
  scopeLevel: number;
  reloadUntil: number;
  /** Instante do renascimento agendado (0 vivo). Sem setTimeout: some junto com o mundo. */
  respawnAt: number;
  history: FpsHistorySample[];
  team: FpsTeam;
  /** Sequências da sessão (reiniciam em "resync"/reconexão): último tiro e última troca de arma. */
  lastCombatSeq: number; weaponAck: number;
  /** Último dano levado: os bots viram para quem atirou. */
  lastDamage?: { by: string; at: number; eventId: number };
};

/** O mundo carrega o mapa da sala: colisão, linhas de tiro e renascimentos usam este. */
export type FpsWorld = {
  tick: number; actors: Map<string, FpsActor>; map: FpsMap;
  /** Eventos desde o último snapshot enviado (ver `takeFpsEvents`). */
  events: FpsEvent[]; eventSeq: number;
  /** Placar por time e kill feed: atualizados no próprio abate, para humanos e bots. */
  teamScore: FpsTeamScore; feed: FpsFeedEntry[]; feedVersion: number;
  /** Estatísticas de quem saiu no meio da partida: continuam no placar final. */
  departed: FpsMatchStats[];
  random: () => number;
};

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

/**
 * Renasce no lado do próprio time, num ponto sorteado entre os livres (ninguém vivo em cima)
 * e longe dos inimigos. Sem ponto seguro, fica com o mais distante dos inimigos.
 */
export function chooseFpsSpawn(world: FpsWorld, actor: FpsActor, random = world.random): FpsSpawn {
  const others = [...world.actors.values()].filter((other) => other !== actor && other.alive);
  const enemies = others.filter((other) => other.team !== actor.team);
  const scored = teamSpawns(world.map, actor.team).map((spawn) => ({
    spawn,
    enemy: enemies.length ? Math.min(...enemies.map((other) => Math.hypot(spawn.x - other.body.x, spawn.z - other.body.z))) : Infinity,
    occupied: others.some((other) => Math.hypot(spawn.x - other.body.x, spawn.z - other.body.z) < FPS_PHYSICS.radius * 2.5 && Math.abs((spawn.y ?? 0) - other.body.y) < 1.5),
  }));
  const free = scored.filter((entry) => !entry.occupied);
  const candidates = free.length ? free : scored;
  const safe = candidates.filter((entry) => entry.enemy >= SAFE_SPAWN_DISTANCE);
  const pool = safe.length ? safe : [candidates.reduce((best, entry) => entry.enemy > best.enemy ? entry : best)];
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))].spawn;
}

function newActor(player: FpsPlayer, team: FpsTeam, spawn: FpsSpawn): FpsActor {
  const loadout = { ...FPS_DEFAULT_LOADOUT };
  const body = initialBody(spawn.x, spawn.z, spawn.y);
  return { id: player.id, body, duck: 0, yaw: spawn.yaw, pitch: 0, lastSeq: 0, lastReceivedSeq: 0,
    queue: [], lastInput: null, starvedTicks: 0, rateWindowAt: 0, rateCount: 0, walking: false,
    health: 100, armor: FPS_ARMOR.full, helmet: FPS_ARMOR.helmet,
    alive: true, deaths: 0, kills: 0, headshots: 0, shots: 0, hits: 0, protectedUntil: 0,
    weapon: loadout.primary, ammo: freshAmmo(loadout), loadout, equipped: { ...loadout },
    shotIndex: 0, lastShotAt: 0, nextFireAt: 0, deployUntil: 0, scopeLevel: 0, reloadUntil: 0, respawnAt: 0,
    history: [], team, lastCombatSeq: 0, weaponAck: 0 };
}

export function createFpsWorld(players: FpsPlayer[], map: FpsMap = ACTIVE_MAP, random: () => number = Math.random): FpsWorld {
  // Cada time sorteia a ordem dos seus pontos: ninguém nasce empilhado e a partida não começa
  // sempre igual.
  const order: Record<FpsTeam, FpsSpawn[]> = { ct: [], tr: [] };
  for (const team of ["ct", "tr"] as const) {
    const spots = [...teamSpawns(map, team)];
    for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    order[team] = spots;
  }
  const placed: Record<FpsTeam, number> = { ct: 0, tr: 0 };
  return {
    tick: 0, map, events: [], eventSeq: 0, teamScore: { ct: 0, tr: 0 }, feed: [], feedVersion: 0, departed: [], random,
    actors: new Map(players.map((player) => {
      const team: FpsTeam = player.team ?? "tr";
      const spots = order[team];
      return [player.id, newActor(player, team, spots[placed[team]++ % spots.length])];
    })),
  };
}

/** Equipa na hora (início da partida e bots): troca arma e munição. No meio da vida use a ação "loadout". */
export function applyFpsLoadout(actor: FpsActor, loadout: FpsLoadout): void {
  actor.loadout = normalizeLoadout(loadout);
  actor.equipped = { ...actor.loadout };
  actor.ammo = freshAmmo(actor.equipped);
  actor.weapon = actor.equipped.primary;
  actor.reloadUntil = 0; actor.scopeLevel = 0; actor.deployUntil = 0;
}

/**
 * Nova sessão do cliente (reconexão ou cena remontada): as sequências de entrada, tiro e troca
 * de arma recomeçam do zero dos dois lados. Sem isto o servidor recusaria os tiros de um
 * cliente que recarregou a página (o `fireSeq` dele volta a 1).
 */
export function resetFpsActorInput(actor: FpsActor): void {
  actor.queue.length = 0;
  actor.lastReceivedSeq = 0;
  actor.lastSeq = 0;
  actor.rateWindowAt = 0;
  actor.rateCount = 0;
  actor.lastCombatSeq = 0;
  actor.weaponAck = 0;
  actor.starvedTicks = 0;
}

export function queueFpsInput(actor: FpsActor, value: unknown, now = fpsNow()): boolean {
  if (!value || typeof value !== "object") return false;
  const packet = value as Partial<FpsInputPacket>;
  const input = packet.input;
  if (!Number.isSafeInteger(packet.seq) || packet.seq! < 1 || packet.seq! <= actor.lastReceivedSeq || packet.seq! > 2_000_000_000) return false;
  if (!input || typeof input !== "object" || !Number.isFinite(input.forward) || Math.abs(input.forward) > 1 || !Number.isFinite(input.right) || Math.abs(input.right) > 1 ||
      !Number.isFinite(input.yaw) || Math.abs(input.yaw) > Math.PI + .01 || !Number.isFinite(packet.pitch) || Math.abs(packet.pitch!) > PITCH_LIMIT ||
      typeof input.jump !== "boolean" || typeof input.crouch !== "boolean" || typeof input.walk !== "boolean") return false;
  if (!actor.alive) return false;
  // 60 por segundo é o normal; a folga cobre a rajada que chega depois de um soluço da rede.
  if (now - actor.rateWindowAt >= 1000) { actor.rateWindowAt = now; actor.rateCount = 0; }
  if (++actor.rateCount > 150 || actor.queue.length >= MAX_QUEUE) return false;
  actor.queue.push({ seq: packet.seq!, input: { forward: input.forward, right: input.right, yaw: input.yaw,
    jump: input.jump, crouch: input.crouch, walk: input.walk }, pitch: packet.pitch! });
  actor.lastReceivedSeq = packet.seq!;
  return true;
}

const idleInput: FpsInput = { forward: 0, right: 0, yaw: 0, jump: false, crouch: false, walk: false };
const repeatInput: FpsInput = { ...idleInput };

function simulate(world: FpsWorld, actor: FpsActor, input: FpsInput): void {
  stepBodyInto(actor.body, actor.body, input, world.map);
  actor.duck = stepDuck(actor.duck, actor.body.crouched, FPS_PHYSICS.tickSeconds);
}

/** Um corpo parado também cai: morto, desconectado ou sem entrada, a gravidade continua valendo. */
function simulateIdle(world: FpsWorld, actor: FpsActor, crouch = false): void {
  idleInput.yaw = actor.yaw; idleInput.crouch = crouch;
  simulate(world, actor, idleInput);
}

/**
 * Consome as entradas de um jogador neste tick. Todas as que chegaram são processadas (até
 * FPS_MAX_CATCHUP), uma por passo da física, exatamente como o cliente as previu. Sem entrada,
 * espera FPS_STARVE_GRACE ticks (o vai-e-vem normal da rede: um tick vem com 0, o outro com 2)
 * e então segue repetindo a última (sem pulo) por um tempo curto e depois para.
 */
function consumeInputs(world: FpsWorld, actor: FpsActor): void {
  let processed = 0;
  while (actor.queue.length && processed < FPS_MAX_CATCHUP) {
    const packet = actor.queue.shift()!;
    simulate(world, actor, packet.input);
    if (actor.protectedUntil && (Math.abs(packet.input.forward) + Math.abs(packet.input.right) > 0)) actor.protectedUntil = 0;
    actor.yaw = packet.input.yaw;
    actor.pitch = packet.pitch;
    actor.walking = packet.input.walk;
    actor.lastSeq = packet.seq;
    actor.lastInput = packet.input;
    processed++;
  }
  if (processed) { actor.starvedTicks = 0; return; }
  actor.starvedTicks++;
  if (actor.starvedTicks <= FPS_STARVE_GRACE) return;
  const last = actor.lastInput;
  if (last && actor.starvedTicks <= FPS_STARVE_GRACE + STARVE_REPEAT) {
    Object.assign(repeatInput, last); repeatInput.jump = false;
    simulate(world, actor, repeatInput);
  } else simulateIdle(world, actor, last?.crouch ?? false);
}

export function advanceFpsWorld(world: FpsWorld, players: FpsPlayer[], at = fpsNow()): void {
  world.tick++;
  for (const actor of world.actors.values()) {
    const player = players.find((item) => item.id === actor.id);
    if (!actor.alive) {
      actor.queue.length = 0;
      simulateIdle(world, actor);
      if (actor.respawnAt && at >= actor.respawnAt) respawnFpsActor(world, actor, at);
    } else if (!player?.connected) {
      actor.queue.length = 0;
      simulateIdle(world, actor);
    } else consumeInputs(world, actor);
  }
  for (const actor of world.actors.values()) {
    actor.history.push({ at, x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, crouched: actor.body.crouched });
    while (actor.history.length > 2 && (at - actor.history[0].at > FPS_HISTORY_MS + 50 || actor.history.length > 48)) actor.history.shift();
    if (actor.reloadUntil && at >= actor.reloadUntil) finishReload(actor);
  }
}

function finishReload(actor: FpsActor) {
  const weapon = FPS_WEAPONS[actor.weapon]; const ammo = actor.ammo[actor.weapon];
  const count = Math.min(weapon.magazine - ammo.magazine, ammo.reserve);
  ammo.magazine += count; ammo.reserve -= count; actor.reloadUntil = 0;
}

type EventInput = FpsEvent extends infer E ? E extends FpsEvent ? Omit<E, "id" | "tick" | "at"> : never : never;
function emit<E extends EventInput>(world: FpsWorld, at: number, event: E): E & { id: number; tick: number; at: number } {
  const full = { ...event, id: ++world.eventSeq, tick: world.tick, at } as E & { id: number; tick: number; at: number };
  world.events.push(full as unknown as FpsEvent);
  // Sem destinatário (partida sem humanos conectados) a fila não cresce sem limite.
  if (world.events.length > 512) world.events.splice(0, world.events.length - 512);
  return full;
}

/** Eventos desde o último snapshot; a fila é esvaziada. */
export function takeFpsEvents(world: FpsWorld): FpsEvent[] {
  const events = world.events;
  world.events = [];
  return events;
}

export function respawnFpsActor(world: FpsWorld, actor: FpsActor, at = fpsNow()): void {
  const spawn = chooseFpsSpawn(world, actor);
  actor.body = initialBody(spawn.x, spawn.z, spawn.y);
  actor.duck = 0;
  actor.yaw = spawn.yaw; actor.pitch = 0;
  actor.queue.length = 0; actor.lastInput = null; actor.starvedTicks = 0;
  actor.health = 100;
  actor.armor = FPS_ARMOR.full;
  actor.helmet = FPS_ARMOR.helmet;
  actor.alive = true;
  actor.respawnAt = 0;
  actor.protectedUntil = at + PROTECTION_MS;
  actor.equipped = { ...actor.loadout };
  actor.ammo = freshAmmo(actor.equipped);
  actor.weapon = actor.equipped.primary;
  actor.shotIndex = 0; actor.lastShotAt = 0; actor.nextFireAt = 0; actor.deployUntil = 0; actor.reloadUntil = 0; actor.scopeLevel = 0;
  // A posição de antes da morte não pode ser rebobinada: o histórico recomeça aqui.
  actor.history = [{ at, x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, crouched: false }];
  emit(world, at, { type: "respawn", actor: actor.id, x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, protectedUntil: actor.protectedUntil });
}

const lerpAngle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/**
 * A pose do alvo no instante `at`, interpolada entre as amostras do histórico (compensação de
 * latência). Fora da janela fica na amostra mais próxima.
 */
export function rewindActor(actor: FpsActor, at: number): FpsHitPose {
  const history = actor.history;
  if (!history.length) return { x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, crouched: actor.body.crouched };
  const last = history[history.length - 1];
  if (at >= last.at) return { ...last };
  if (at <= history[0].at) return { ...history[0] };
  let index = history.length - 1;
  while (index > 0 && history[index - 1].at > at) index--;
  const a = history[index - 1], b = history[index];
  const t = (at - a.at) / Math.max(1e-6, b.at - a.at);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, yaw: lerpAngle(a.yaw, b.yaw, t), crouched: t < .5 ? a.crouched : b.crouched };
}

/** O atacante está às costas do alvo? Usado pela execução da faca. */
function isBehind(attacker: { x: number; z: number }, target: FpsHitPose): boolean {
  const forwardX = -Math.sin(target.yaw), forwardZ = -Math.cos(target.yaw);
  const dx = attacker.x - target.x, dz = attacker.z - target.z;
  const length = Math.hypot(dx, dz) || 1;
  return (forwardX * dx + forwardZ * dz) / length < -0.3;
}

const isWeaponId = (value: unknown): value is FpsWeaponId => typeof value === "string" && Object.prototype.hasOwnProperty.call(FPS_WEAPONS, value);
const point = (origin: FpsVec3, dir: FpsVec3, distance: number): FpsVec3 => ({ x: origin.x + dir.x * distance, y: origin.y + dir.y * distance, z: origin.z + dir.z * distance });

/**
 * Ação de combate de um jogador ou bot. Toda a contabilidade (eventos, placar do time, feed)
 * acontece aqui, para humanos e bots igualmente. `at` é o relógio do servidor.
 */
export function combatAction(world: FpsWorld, players: FpsPlayer[], actorId: string, value: FpsCombatAction, at = fpsNow()): boolean {
  const actor = world.actors.get(actorId);
  if (!actor || !value || typeof value !== "object") return false;
  const action = value as FpsCombatAction;

  // O loadout pode ser escolhido a qualquer momento e passa a valer na próxima vida.
  if (action.type === "loadout") { actor.loadout = normalizeLoadout(action); return true; }

  if (action.type === "weapon") {
    if (Number.isSafeInteger(action.seq) && action.seq! > 0) actor.weaponAck = Math.max(actor.weaponAck, action.seq!);
    if (!actor.alive || !isWeaponId(action.weapon) || !loadoutWeapons(actor.equipped).includes(action.weapon)) return false;
    if (actor.weapon === action.weapon) return true;
    // Trocar cancela a recarga e a luneta, mas não zera a cadência: trocar e voltar não pula o ferrolho.
    actor.weapon = action.weapon; actor.reloadUntil = 0; actor.scopeLevel = 0;
    actor.deployUntil = at + FPS_WEAPONS[action.weapon].deployMs;
    emit(world, at, { type: "weapon", actor: actorId, weapon: action.weapon });
    return true;
  }
  if (!actor.alive) return false;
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
    emit(world, at, { type: "reload", actor: actorId, weapon: actor.weapon, until: actor.reloadUntil });
    return true;
  }
  if (action.type !== "fire") return false;

  if (!Number.isSafeInteger(action.seq) || !Number.isFinite(action.yaw) || !Number.isFinite(action.pitch) || Math.abs(action.pitch) > PITCH_LIMIT) return false;
  if (action.viewAt !== undefined && !Number.isFinite(action.viewAt)) return false;
  if (action.seq <= actor.lastCombatSeq || action.seq > actor.lastCombatSeq + 1000) return false;
  actor.lastCombatSeq = action.seq;

  const weapon = FPS_WEAPONS[actor.weapon];
  const melee = actor.weapon === "knife";
  const heavy = melee && !!action.heavy;
  const cadence = heavy ? weapon.heavyFireMs ?? weapon.fireMs : weapon.fireMs;
  // Um tick de folga para a variação da rede. A próxima janela conta do horário previsto, não
  // da chegada: chegar adiantado não acelera a cadência sustentada.
  if (actor.reloadUntil || at < actor.deployUntil - FPS_TICK_MS || at < actor.nextFireAt - FPS_TICK_MS) return false;
  const ammo = actor.ammo[actor.weapon];
  if (!melee && ammo.magazine <= 0) return false;
  if (!melee) ammo.magazine--;

  const shotIndex = nextShotIndex(actor.weapon, actor, at);
  actor.shotIndex = shotIndex;
  actor.lastShotAt = at;
  actor.nextFireAt = Math.max(at, actor.nextFireAt) + cadence;
  actor.shots++;
  actor.protectedUntil = 0;

  const recoil = recoilAt(actor.weapon, shotIndex);
  const cone = inaccuracy(actor.weapon, { speed: horizontalSpeed(actor.body), grounded: actor.body.grounded, crouched: actor.body.crouched, shotIndex, scoped: actor.scopeLevel > 0 });
  // A luneta fecha a cada disparo, como no CS (o cliente faz o mesmo).
  if (weapon.zoom) actor.scopeLevel = 0;
  const origin = { x: actor.body.x, y: actor.body.y + eyeHeight(actor.duck), z: actor.body.z };
  // Alvos na pose em que o atirador os via (até 400 ms atrás); bots e ações sem `viewAt` usam o agora.
  const targetAt = action.viewAt === undefined ? at : clamp(action.viewAt, at - FPS_HISTORY_MS, at);
  const targets: { actor: FpsActor; pose: FpsHitPose }[] = [];
  for (const other of world.actors.values()) {
    // Sem fogo amigo: a bala atravessa os companheiros de time.
    if (other === actor || !other.alive || other.team === actor.team) continue;
    targets.push({ actor: other, pose: action.viewAt === undefined ? { x: other.body.x, y: other.body.y, z: other.body.z, yaw: other.yaw, crouched: other.body.crouched } : rewindActor(other, targetAt) });
  }

  const shot = emit(world, at, { type: "shot", shooter: actorId, weapon: actor.weapon, ...(melee ? { heavy } : {}),
    from: origin, dir: { x: 0, y: 0, z: -1 }, hitPoint: origin, normal: null, surface: null } as Omit<FpsShotEvent, "id" | "tick" | "at">);
  const impacts: FpsImpact[] = [];
  let hitAnything = false;

  for (let pellet = 0; pellet < weapon.pellets; pellet++) {
    const spread = spreadOffset(actorId, shotIndex, pellet, cone);
    const yaw = action.yaw + recoil.yaw + spread.yaw;
    const pitch = clamp(action.pitch + recoil.pitch + spread.pitch, -PITCH_LIMIT, PITCH_LIMIT);
    const direction = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };
    if (pellet === 0) shot.dir = direction;

    const wall = raycastWorld(world.map, origin, direction, weapon.range);
    let closest = wall ? wall.distance : weapon.range;
    let target: (typeof targets)[number] | undefined;
    let region: FpsHitRegion = "chest";
    for (const candidate of targets) {
      if (!candidate.actor.alive) continue;
      const hit = raycastPlayer(origin, direction, candidate.pose, weapon.range);
      if (!hit || hit.distance >= closest) continue;
      closest = hit.distance; target = candidate; region = hit.region;
    }
    if (!target) {
      impacts.push(wall ? { hitPoint: wall.point, normal: wall.normal, surface: wall.surface } : { hitPoint: point(origin, direction, weapon.range), normal: null, surface: null });
      continue;
    }
    const victim = target.actor;
    const hitPoint = point(origin, direction, closest);
    impacts.push({ hitPoint, normal: { x: -direction.x, y: -direction.y, z: -direction.z }, surface: "player", victim: victim.id });
    // A proteção de respawn é do alvo; ela cai sozinha quando o protegido se move ou atira.
    if (at < victim.protectedUntil) continue;

    hitAnything = true;
    const behind = melee && isBehind(origin, target.pose);
    const base = melee
      ? heavy ? (behind ? weapon.heavyDamage ?? 180 : 65) : weapon.damage * (behind ? 2 : 1)
      : weapon.damage * HIT_MULTIPLIERS[region];
    const isHead = region === "head" && !melee;
    const effect = applyArmor(base, weapon, victim.armor, victim.helmet, isHead);
    const armorDamage = Math.min(victim.armor, Math.round(effect.armor));
    victim.armor = Math.max(0, victim.armor - effect.armor);
    const damage = Math.max(1, Math.round(effect.health));
    victim.health = Math.max(0, victim.health - damage);
    if (isHead) actor.headshots++;
    const killed = victim.health <= 0;
    const hit = emit(world, at, { type: "hit", shotId: shot.id, shooter: actorId, victim: victim.id, weapon: actor.weapon, damage, armorDamage,
      region: melee ? "chest" : region, headshot: isHead, point: hitPoint, dir: direction, health: victim.health, armor: Math.round(victim.armor), killed });
    victim.lastDamage = { by: actorId, at, eventId: hit.id };

    if (killed) {
      victim.alive = false; victim.deaths++; actor.kills++;
      victim.respawnAt = at + FPS_RESPAWN_MS; victim.reloadUntil = 0; victim.scopeLevel = 0;
      world.teamScore[actor.team]++;
      const kill = emit(world, at, { type: "kill", killer: actorId, victim: victim.id, weapon: actor.weapon, headshot: isHead, killerTeam: actor.team, victimTeam: victim.team });
      const killerName = players.find((item) => item.id === actorId)?.name ?? "Jogador";
      const victimName = players.find((item) => item.id === victim.id)?.name ?? "Jogador";
      world.feed = [{ id: kill.id, actor: killerName, target: victimName, actorTeam: actor.team, targetTeam: victim.team, weapon: actor.weapon, headshot: isHead, at }, ...world.feed].slice(0, FEED_SIZE);
      world.feedVersion++;
    }
  }
  Object.assign(shot, impacts[0]);
  if (weapon.pellets > 1) shot.pellets = impacts;
  if (hitAnything) actor.hits++;
  return true;
}

/** Tira o jogador do mundo guardando as estatísticas para o placar final. */
export function removeFpsActor(world: FpsWorld, player: Pick<FpsPlayer, "id" | "name">): void {
  const actor = world.actors.get(player.id);
  if (!actor) return;
  world.departed.push(actorStats(actor, player.name));
  world.actors.delete(player.id);
}

export const actorStats = (actor: FpsActor, name: string): FpsMatchStats => ({
  playerId: actor.id, name, team: actor.team, kills: actor.kills, deaths: actor.deaths, headshots: actor.headshots, shots: actor.shots,
  accuracy: actor.shots ? Math.round((actor.hits / actor.shots) * 100) : 0,
});

const q = (value: number, scale: number) => Math.round(value * scale) / scale;

/** Estado dinâmico de todos: montado uma vez por tick e compartilhado entre os destinatários. */
export function fpsSnapshotPlayers(world: FpsWorld, players: FpsPlayer[]): FpsSnapshotPlayer[] {
  const out: FpsSnapshotPlayer[] = [];
  for (const player of players) {
    const actor = world.actors.get(player.id);
    if (!actor) continue;
    const body = actor.body;
    out.push({ id: player.id, connected: player.connected,
      x: q(body.x, 1000), y: q(body.y, 1000), z: q(body.z, 1000), vx: q(body.vx, 100), vy: q(body.vy, 100), vz: q(body.vz, 100),
      yaw: q(actor.yaw, 10000), pitch: q(actor.pitch, 10000), crouched: body.crouched, grounded: body.grounded, walking: actor.walking,
      health: actor.health, armor: Math.round(actor.armor), alive: actor.alive, protectedUntil: actor.protectedUntil, weapon: actor.weapon });
  }
  return out;
}

export function fpsRoster(world: FpsWorld, players: FpsPlayer[]): FpsRosterEntry[] {
  return players.flatMap((player) => {
    const actor = world.actors.get(player.id);
    return actor ? [{ id: player.id, name: player.name, color: player.color, team: actor.team, ...(player.isBot ? { isBot: true } : {}), connected: player.connected,
      kills: actor.kills, deaths: actor.deaths, headshots: actor.headshots, shots: actor.shots, hits: actor.hits }] : [];
  });
}

/**
 * Snapshot de um destinatário. `shared` permite reaproveitar o que é igual para todos; `roster`
 * null omite o roster (o servidor só o manda quando mudou).
 */
export function fpsSnapshot(world: FpsWorld, players: FpsPlayer[], selfId: string, at = fpsNow(),
  shared: { players?: FpsSnapshotPlayer[]; roster?: FpsRosterEntry[] | null; events?: FpsEvent[] } = {}): FpsSnapshot | null {
  const self = world.actors.get(selfId);
  if (!self) return null;
  const roster = shared.roster === null ? undefined : shared.roster ?? fpsRoster(world, players);
  return {
    tick: world.tick, at,
    players: shared.players ?? fpsSnapshotPlayers(world, players),
    ...(roster ? { roster } : {}),
    events: shared.events ?? world.events,
    self: { body: { ...self.body }, lastSeq: self.lastSeq, duck: self.duck },
    combat: { health: self.health, armor: Math.round(self.armor), helmet: self.helmet, alive: self.alive, protectedUntil: self.protectedUntil,
      weapon: self.weapon, weaponAck: self.weaponAck, fireAck: self.lastCombatSeq, ammo: self.ammo, shotIndex: self.shotIndex, scopeLevel: self.scopeLevel,
      loadout: self.loadout, equipped: self.equipped, reloadUntil: self.reloadUntil, deployUntil: self.deployUntil, nextFireAt: self.nextFireAt,
      respawnAt: self.respawnAt, deaths: self.deaths, kills: self.kills },
  };
}
