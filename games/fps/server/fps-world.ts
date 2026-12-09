import { patioMap } from "../shared/map.js";
import { initialBody, stepBody, type FpsBody } from "../shared/movement.js";
import type { FpsCombatEvent, FpsCombatAction, FpsInputPacket, FpsPlayer, FpsSnapshot } from "../shared/types.js";
import { FPS_WEAPONS, type FpsWeaponId } from "../shared/weapons.js";

export type FpsActor = {
  body: FpsBody;
  yaw: number;
  pitch: number;
  lastSeq: number;
  lastReceivedSeq: number;
  queue: FpsInputPacket[];
  rateWindowAt: number;
  rateCount: number;
  health: number; alive: boolean; deaths: number; kills: number; headshots: number; shots: number; hits: number; protectedUntil: number;
  weapon: FpsWeaponId; ammo: Record<FpsWeaponId, { magazine: number; reserve: number }>;
  lastShotAt: number; reloadUntil: number; history: { at: number; x: number; y: number; z: number; crouched: boolean }[];
  event?: FpsCombatEvent; eventId: number; lastCombatSeq: number;
};
export type FpsWorld = { tick: number; actors: Map<string, FpsActor> };

export function chooseFpsSpawn(world: FpsWorld, actor: FpsActor): { x: number; z: number; yaw: number } {
  const opponents = [...world.actors.values()].filter((other) => other !== actor && other.alive);
  return patioMap.spawns.map((spawn) => ({ spawn, nearest: opponents.length ? Math.min(...opponents.map((other) => Math.hypot(spawn.x - other.body.x, spawn.z - other.body.z))) : Infinity }))
    .sort((a,b) => b.nearest - a.nearest)[0].spawn;
}

export function createFpsWorld(players: FpsPlayer[]): FpsWorld {
  return { tick: 0, actors: new Map(players.map((player, index) => {
    const spawn = patioMap.spawns[index % patioMap.spawns.length];
    const ammo = Object.fromEntries(Object.values(FPS_WEAPONS).map((weapon) => [weapon.id, { magazine: weapon.magazine, reserve: weapon.reserve }])) as FpsActor["ammo"];
    return [player.id, { body: initialBody(spawn.x, spawn.z), yaw: spawn.yaw, pitch: 0, lastSeq: 0, lastReceivedSeq: 0,
      queue: [], rateWindowAt: 0, rateCount: 0, health: 100, alive: true, deaths: 0, kills: 0, headshots: 0, shots: 0, hits: 0, protectedUntil: 0,
      weapon: "rifle", ammo, lastShotAt: 0, reloadUntil: 0, history: [], eventId: 0, lastCombatSeq: 0 } satisfies FpsActor];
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
      !Number.isFinite(input.yaw) || Math.abs(input.yaw) > Math.PI + .01 || !Number.isFinite(packet.pitch) || Math.abs(packet.pitch!) > 1.45 ||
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
    if (!actor.alive) continue;
    actor.body = stepBody(actor.body, packet.input, patioMap);
    if (actor.protectedUntil && (Math.abs(packet.input.forward) + Math.abs(packet.input.right) > 0)) actor.protectedUntil = 0;
    actor.yaw = packet.input.yaw;
    actor.pitch = packet.pitch;
    actor.lastSeq = packet.seq;
  }
  const now = Date.now();
  for (const actor of world.actors.values()) {
    actor.history.push({ at: now, x: actor.body.x, y: actor.body.y, z: actor.body.z, crouched: actor.body.crouched });
    while (actor.history.length > 16 || (actor.history.length > 2 && now - actor.history[0].at > 250)) actor.history.shift();
    if (actor.reloadUntil && now >= actor.reloadUntil) finishReload(actor);
  }
}

function finishReload(actor: FpsActor) {
  const weapon = FPS_WEAPONS[actor.weapon]; const ammo = actor.ammo[actor.weapon];
  const count = Math.min(weapon.magazine - ammo.magazine, ammo.reserve);
  ammo.magazine += count; ammo.reserve -= count; actor.reloadUntil = 0;
}

export function combatAction(world: FpsWorld, players: FpsPlayer[], actorId: string, action: FpsCombatAction, at = Date.now()): boolean {
  const actor = world.actors.get(actorId);
  if (!actor || !actor.alive) return false;
  if (action.type === "weapon") { if (!(action.weapon in FPS_WEAPONS)) return false; actor.weapon = action.weapon; actor.reloadUntil = 0; return true; }
  if (action.type === "reload") {
    const weapon = FPS_WEAPONS[actor.weapon]; const ammo = actor.ammo[actor.weapon];
    if (actor.reloadUntil || ammo.magazine >= weapon.magazine || ammo.reserve <= 0) return false;
    actor.reloadUntil = at + weapon.reloadMs; actor.event = { id: ++actor.eventId, type: "reload", actorId, at }; return true;
  }
  if (!Number.isSafeInteger(action.seq) || !Number.isFinite(action.yaw) || !Number.isFinite(action.pitch) || Math.abs(action.pitch) > 1.45 || !Number.isFinite(action.shotAt)) return false;
  if (action.seq <= actor.lastCombatSeq || action.seq > actor.lastCombatSeq + 1000) return false;
  actor.lastCombatSeq = action.seq;
  const weapon = FPS_WEAPONS[actor.weapon]; const ammo = actor.ammo[actor.weapon];
  if (actor.reloadUntil || at - actor.lastShotAt < weapon.fireMs || ammo.magazine <= 0) return false;
  actor.lastShotAt = at; ammo.magazine--; actor.shots++;
  actor.protectedUntil = 0;
  actor.event = { id: ++actor.eventId, type: "shot", actorId, at };
  const targetAt = Math.max(at - 200, Math.min(at, action.shotAt));
  const origin = { x: actor.body.x, y: actor.body.y + (actor.body.crouched ? .96 : 1.58), z: actor.body.z };
  const direction = { x: -Math.sin(action.yaw) * Math.cos(action.pitch), y: Math.sin(action.pitch), z: -Math.cos(action.yaw) * Math.cos(action.pitch) };
  let hitTarget = false;
  for (const pellet of Array.from({length: weapon.pellets}, (_, i) => i)) {
    const spread = weapon.pellets > 1 ? (pellet - (weapon.pellets - 1) / 2) * .018 : 0;
    const pelletDir = { ...direction, x: direction.x + spread, y: direction.y + spread * .35 };
    // Reassign a direction local to each pellet for the slab test.
    const hit = (center: {x:number;y:number;z:number}, half: {x:number;y:number;z:number}) => {
      let near = 0, far = weapon.range;
      for (const axis of ["x", "y", "z"] as const) { const d=pelletDir[axis],o=origin[axis],lo=center[axis]-half[axis],hi=center[axis]+half[axis]; if(Math.abs(d)<1e-8){if(o<lo||o>hi)return Infinity;continue;} let a=(lo-o)/d,b=(hi-o)/d;if(a>b)[a,b]=[b,a];near=Math.max(near,a);far=Math.min(far,b);if(near>far)return Infinity; } return near>=0&&near<=weapon.range?near:Infinity;
    };
    let closest = Infinity;
    for (const box of patioMap.boxes) closest = Math.min(closest, hit({ x: box.x, y: box.y + box.height / 2, z: box.z }, { x: box.width/2, y: box.height/2, z: box.depth/2 }));
    let target: FpsActor | undefined; let region: "head"|"body"|"legs" = "body";
    for (const other of world.actors.values()) {
      if (other === actor || !other.alive) continue;
      const sample = [...other.history].reverse().find((item) => item.at <= targetAt) ?? other.history[0] ?? { ...other.body, at };
      const h = sample.crouched ? 1.08 : 1.72;
      const candidates = [{region:"head" as const, y:sample.y+h-.18, half:{x:.2,y:.19,z:.2}}, {region:"body" as const,y:sample.y+h*.58,half:{x:.34,y:.38,z:.22}}, {region:"legs" as const,y:sample.y+.38,half:{x:.28,y:.38,z:.2}}];
      for (const candidate of candidates) { const distance=hit({x:sample.x,y:candidate.y,z:sample.z},candidate.half); if(distance<closest){closest=distance;target=other;region=candidate.region;} }
    }
    if (target && at >= actor.protectedUntil) {
      hitTarget = true;
      const damage = Math.round(weapon.damage[region] / weapon.pellets);
      target.health = Math.max(0, target.health - damage);
      const targetId = [...world.actors].find(([, value]) => value === target)?.[0];
      target.event = { id: ++target.eventId, type: region === "head" ? "headshot" : "hit", actorId, targetId, damage, region, at };
      actor.event = { id: ++actor.eventId, type: region === "head" ? "headshot" : "hit", actorId, targetId, damage, region, at };
      if (region === "head") actor.headshots++;
      if (target.health <= 0) {
        target.alive = false; target.deaths++; actor.kills++;
        target.event = { id: ++target.eventId, type: "death", actorId, targetId, damage, region, at };
        actor.event = { id: ++actor.eventId, type: "kill", actorId, targetId, damage, region, at };
        const timer = setTimeout(() => { const spawn = chooseFpsSpawn(world,target!); target!.body = initialBody(spawn.x,spawn.z);target!.queue.length=0;target!.health=100;target!.alive=true;target!.protectedUntil=Date.now()+2000;target!.ammo=Object.fromEntries(Object.values(FPS_WEAPONS).map((item)=>[item.id,{magazine:item.magazine,reserve:item.reserve}])) as FpsActor["ammo"];target!.event={id:++target!.eventId,type:"respawn",actorId:[...world.actors].find(([,value])=>value===target)?.[0]??"",at:Date.now()}; }, 3000);
        timer.unref();
      }
    }
  }
  if (hitTarget) actor.hits++;
  return true;
}

export function fpsSnapshot(world: FpsWorld, players: FpsPlayer[], selfId: string, at = Date.now()): FpsSnapshot | null {
  const self = world.actors.get(selfId);
  if (!self) return null;
  return { tick: world.tick, at, self: { body: { ...self.body }, lastSeq: self.lastSeq }, combat: { health:self.health,alive:self.alive,protectedUntil:self.protectedUntil,weapon:self.weapon,ammo:self.ammo,deaths:self.deaths,kills:self.kills,event:self.event },
    players: players.flatMap((player) => {
      const actor = world.actors.get(player.id);
      return actor ? [{ id: player.id, name: player.name, color: player.color, connected: player.connected,
        x: actor.body.x, y: actor.body.y, z: actor.body.z, yaw: actor.yaw, pitch: actor.pitch, crouched: actor.body.crouched, health:actor.health,alive:actor.alive,protectedUntil:actor.protectedUntil,
        kills:actor.kills,deaths:actor.deaths,headshots:actor.headshots,shots:actor.shots,hits:actor.hits,weapon:actor.weapon,event:actor.event }] : [];
    }) };
}
