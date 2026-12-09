import { ACTIVE_MAP } from "../shared/map.js";
import { chestHeight, eyeHeight } from "../shared/hitboxes.js";
import { horizontalSpeed } from "../shared/movement.js";
import { nextShotIndex, recoilAt } from "../shared/recoil.js";
import type { FpsBotDifficulty, FpsCombatAction, FpsInputPacket, FpsPlayer } from "../shared/types.js";
import { FPS_WEAPONS, type FpsLoadout, type FpsWeaponId } from "../shared/weapons.js";
import { combatAction, queueFpsInput, type FpsWorld } from "./fps-world.js";

export type FpsBotBrain = { seq: number; combatSeq: number; thinkAt: number; fireAt: number; reactionAt: number; targetId?: string; waypoint: number; burstLeft: number; holdUntil: number };

/**
 * Perfis de dificuldade. Com o cone de imprecisão novo, o que mais separa os níveis é
 * quanto o bot compensa o padrão de recuo e quão curtas são suas rajadas — não só a mira.
 */
const tuning: Record<FpsBotDifficulty, { reaction: number; aimError: number; burst: number; pause: number; compensation: number; engageRange: number; loadout: FpsLoadout }> = {
  // A pausa é maior que o recoilRecoverMs da arma de propósito: assim cada rajada
  // recomeça no início do padrão, que é como um jogador controla o spray.
  facil: { reaction: 1100, aimError: 0.06, burst: 8, pause: 650, compensation: 0, engageRange: 20, loadout: { primary: "mp5", secondary: "glock" } },
  medio: { reaction: 520, aimError: 0.026, burst: 5, pause: 480, compensation: 0.6, engageRange: 30, loadout: { primary: "m4a1", secondary: "usp" } },
  dificil: { reaction: 280, aimError: 0.02, burst: 4, pause: 420, compensation: 0.78, engageRange: 42, loadout: { primary: "ak47", secondary: "deagle" } },
};

export const botLoadout = (difficulty: FpsBotDifficulty): FpsLoadout => ({ ...tuning[difficulty].loadout });

export function createFpsBotBrains(players: FpsPlayer[]): Map<string, FpsBotBrain> {
  return new Map(players.filter((player) => player.isBot).map((player, index) => [player.id,
    { seq: 0, combatSeq: 0, thinkAt: 0, fireAt: 0, reactionAt: 0, waypoint: index % ACTIVE_MAP.waypoints.length, burstLeft: 0, holdUntil: 0 }]));
}

export function fpsHasLineOfSight(start: { x: number; y: number; z: number }, end: { x: number; y: number; z: number }): boolean {
  for (const box of ACTIVE_MAP.boxes) {
    const low = [box.x - box.width / 2, box.y, box.z - box.depth / 2];
    const high = [box.x + box.width / 2, box.y + box.height, box.z + box.depth / 2];
    const origin = [start.x, start.y, start.z];
    const direction = [end.x - start.x, end.y - start.y, end.z - start.z];
    let near = 0, far = 1, blocked = false;
    for (let axis = 0; axis < 3; axis++) {
      const d = direction[axis], o = origin[axis];
      if (Math.abs(d) < 1e-8) { if (o < low[axis] || o > high[axis]) { blocked = true; break; } continue; }
      let a = (low[axis] - o) / d, b = (high[axis] - o) / d;
      if (a > b) [a, b] = [b, a];
      near = Math.max(near, a); far = Math.min(far, b);
      if (near > far) { blocked = true; break; }
    }
    if (!blocked && near < .99 && far > 0) return false;
  }
  return true;
}

export function advanceFpsBots(world: FpsWorld, players: FpsPlayer[], brains: Map<string, FpsBotBrain>, difficulty: FpsBotDifficulty, at = Date.now()): void {
  const skill = tuning[difficulty];
  for (const player of players) {
    if (!player.isBot) continue;
    const actor = world.actors.get(player.id), brain = brains.get(player.id);
    if (!actor || !brain || !actor.alive || at < brain.thinkAt) continue;
    brain.thinkAt = at + 100;

    // Fase própria por bot, para o erro de mira não oscilar junto em todos eles.
    let phase = 0;
    for (let i = 0; i < player.id.length; i++) phase = (phase * 31 + player.id.charCodeAt(i)) % 997;
    const eye = { x: actor.body.x, y: actor.body.y + eyeHeight(actor.body.crouched), z: actor.body.z };
    let target: FpsPlayer | undefined, targetActor: typeof actor | undefined, targetDistance = Infinity;
    for (const candidate of players) {
      if (candidate.id === player.id) continue;
      const other = world.actors.get(candidate.id);
      if (!other?.alive) continue;
      const distance = Math.hypot(other.body.x - actor.body.x, other.body.z - actor.body.z);
      if (distance >= targetDistance) continue;
      const chest = { x: other.body.x, y: other.body.y + chestHeight(other.body.crouched), z: other.body.z };
      if (fpsHasLineOfSight(eye, chest)) { target = candidate; targetActor = other; targetDistance = distance; }
    }

    let destination = ACTIVE_MAP.waypoints[brain.waypoint];
    let yaw = actor.yaw, pitch = 0, forward = 0, right = 0, crouch = false, walk = false;

    if (target && targetActor) {
      if (brain.targetId !== target.id) { brain.targetId = target.id; brain.reactionAt = at + skill.reaction; brain.burstLeft = skill.burst; }
      const dx = targetActor.body.x - actor.body.x, dz = targetActor.body.z - actor.body.z;
      const dy = targetActor.body.y + chestHeight(targetActor.body.crouched) - eye.y;
      const distance = Math.max(.01, Math.hypot(dx, dz));
      const aimYaw = Math.atan2(-dx, -dz);
      const aimPitch = Math.atan2(dy, distance);
      const weapon = FPS_WEAPONS[actor.weapon];
      const ammo = actor.ammo[actor.weapon];
      const engaging = at >= brain.reactionAt;
      // Alcance efetivo: além dele o bot avança em vez de esvaziar o pente em alvo que não acerta.
      const canShoot = engaging && targetDistance < Math.min(weapon.range * .82, skill.engageRange);

      // Parar para atirar: com o cone novo, disparar correndo erraria quase tudo.
      if (canShoot) { crouch = targetDistance > 18; walk = true; }
      else { forward = 1; right = world.tick % 2 ? .45 : -.45; }

      // Compensa o padrão do tiro que vai sair (não o do anterior) puxando a mira contra ele.
      const compensation = recoilAt(actor.weapon, nextShotIndex(actor.weapon, actor, at));
      const noise = Math.sin((world.tick + phase) * .73) * skill.aimError;
      yaw = aimYaw - compensation.yaw * skill.compensation + noise;
      pitch = aimPitch - compensation.pitch * skill.compensation + noise * .45;

      if (ammo.magazine <= 0 && weapon.magazine > 0) {
        if (ammo.reserve > 0) { combatAction(world, players, player.id, { type: "reload" }, at); brain.fireAt = at + weapon.reloadMs; }
        else combatAction(world, players, player.id, { type: "weapon", weapon: actor.loadout.secondary }, at);
      } else if (canShoot && at >= brain.fireAt && at >= brain.holdUntil) {
        // Só atira parado de verdade: evita gastar o pente no cone de corrida.
        if (horizontalSpeed(actor.body) < 1.2) {
          const shot: FpsCombatAction = { type: "fire", seq: ++brain.combatSeq, yaw, pitch, shotAt: at };
          combatAction(world, players, player.id, shot, at);
          brain.fireAt = at + weapon.fireMs;
          if (--brain.burstLeft <= 0) { brain.burstLeft = skill.burst; brain.holdUntil = at + skill.pause; }
        }
      }
    } else {
      brain.targetId = undefined;
      brain.burstLeft = skill.burst;
      if (Math.hypot(destination.x - actor.body.x, destination.z - actor.body.z) < 2.5) {
        brain.waypoint = (brain.waypoint + 1) % ACTIVE_MAP.waypoints.length;
        destination = ACTIVE_MAP.waypoints[brain.waypoint];
      }
      yaw = Math.atan2(-(destination.x - actor.body.x), -(destination.z - actor.body.z));
      forward = .85;
      const primary = actor.loadout.primary as FpsWeaponId;
      if (actor.weapon !== primary && actor.ammo[primary].magazine > 0) combatAction(world, players, player.id, { type: "weapon", weapon: primary }, at);
      const ammo = actor.ammo[actor.weapon];
      if (ammo.magazine < FPS_WEAPONS[actor.weapon].magazine && ammo.reserve > 0 && !actor.reloadUntil) combatAction(world, players, player.id, { type: "reload" }, at);
    }

    const input: FpsInputPacket = { seq: ++brain.seq, input: { forward, right, yaw, jump: false, crouch, walk }, pitch };
    queueFpsInput(actor, input, at);
  }
}
