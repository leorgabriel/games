import { ACTIVE_MAP, type FpsMap } from "../shared/map.js";
import { boxesAlongSegment, boxesInRect } from "../shared/mapIndex.js";
import { chestHeight, eyeHeight } from "../shared/hitboxes.js";
import { FPS_PHYSICS, horizontalSpeed } from "../shared/movement.js";
import { nextShotIndex, recoilAt } from "../shared/recoil.js";
import type { FpsBotDifficulty, FpsCombatAction, FpsInputPacket, FpsPlayer } from "../shared/types.js";
import type { FpsInput } from "../shared/movement.js";
import { FPS_WEAPONS, type FpsLoadout, type FpsWeaponId } from "../shared/weapons.js";
import { combatAction, queueFpsInput, type FpsActor, type FpsWorld } from "./fps-world.js";
import { fpsNow } from "./fps-clock.js";

/** `y` é a altura do piso (0 no chão); os mapas de vários níveis precisam dela. */
type Point = { x: number; y?: number; z: number };
/**
 * Estados do bot:
 * - patrol: segue o circuito do mapa, às vezes parando para segurar um ângulo;
 * - engage: inimigo à vista; atira parado e se move de lado entre as rajadas;
 * - cover: com pouca vida ou recarregando, corre para um ponto fora da vista do inimigo;
 * - hunt: perdeu o inimigo de vista (ou ouviu tiro, ou levou dano) e vai até onde ele estava.
 */
type BotMode = "patrol" | "engage" | "cover" | "hunt";
export type FpsBotBrain = {
  seq: number; combatSeq: number; thinkAt: number; fireAt: number; reactionAt: number; targetId?: string;
  waypoint: number; burstLeft: number; holdUntil: number;
  mode: BotMode;
  /** Sentido em que percorre o circuito (metade dos bots anda ao contrário). */
  routeStep: 1 | -1;
  lastSeen?: Point & { at: number };
  cover?: Point; coverUntil: number;
  strafe: 1 | -1;
  /** Parado segurando um ângulo até este instante, olhando para `watchYaw`. */
  watchUntil: number; watchYaw: number;
  /** Detecção de bot preso numa quina: posição de referência e quando conferir. */
  stuckAt: number; stuckX: number; stuckZ: number; unstickUntil: number; unstickRight: number;
  /** Quantas conferências seguidas sem sair do lugar: escala de passo de lado, a pulo, a nova rota. */
  stuckCount: number;
  lastHitEvent: number;
  /** Comando decidido no último pensamento: repetido a cada tick até o próximo (sem o pulo). */
  command?: { input: FpsInput; pitch: number };
};

/**
 * Perfis de dificuldade. Com o cone de imprecisão novo, o que mais separa os níveis é
 * quanto o bot compensa o padrão de recuo e quão curtas são suas rajadas — não só a mira.
 * `retreat`: vida abaixo da qual procura cobertura; `strafe`: se anda de lado entre rajadas.
 */
const tuning: Record<FpsBotDifficulty, { reaction: number; aimError: number; burst: number; pause: number; compensation: number; engageRange: number; hearing: number; retreat: number; strafe: boolean; loadout: FpsLoadout }> = {
  // A pausa é maior que o recoilRecoverMs da arma de propósito: assim cada rajada
  // recomeça no início do padrão, que é como um jogador controla o spray.
  facil: { reaction: 1100, aimError: 0.06, burst: 8, pause: 650, compensation: 0, engageRange: 20, hearing: 18, retreat: 0, strafe: false, loadout: { primary: "m4a1" } },
  medio: { reaction: 520, aimError: 0.026, burst: 5, pause: 480, compensation: 0.6, engageRange: 30, hearing: 30, retreat: 35, strafe: true, loadout: { primary: "m4a1" } },
  dificil: { reaction: 280, aimError: 0.02, burst: 4, pause: 420, compensation: 0.78, engageRange: 42, hearing: 42, retreat: 45, strafe: true, loadout: { primary: "ak47" } },
};

export const botLoadout = (difficulty: FpsBotDifficulty): FpsLoadout => ({ ...tuning[difficulty].loadout });

export function createFpsBotBrains(players: FpsPlayer[], _map: FpsMap = ACTIVE_MAP): Map<string, FpsBotBrain> {
  // Metade percorre o circuito num sentido e metade no outro, para os bots se espalharem.
  const bots = players.filter((player) => player.isBot);
  return new Map(bots.map((player, index) => [player.id, {
    seq: 0, combatSeq: 0, thinkAt: 0, fireAt: 0, reactionAt: 0,
    // -1: escolhe o waypoint mais próximo com caminho livre no primeiro pensamento.
    waypoint: -1,
    burstLeft: 0, holdUntil: 0, mode: "patrol", routeStep: index % 2 ? -1 : 1, coverUntil: 0, strafe: index % 2 ? -1 : 1,
    watchUntil: 0, watchYaw: 0, stuckAt: 0, stuckX: 0, stuckZ: 0, unstickUntil: 0, unstickRight: 0, stuckCount: 0, lastHitEvent: 0,
  } satisfies FpsBotBrain]));
}

export function fpsHasLineOfSight(start: { x: number; y: number; z: number }, end: { x: number; y: number; z: number }, map: FpsMap = ACTIVE_MAP): boolean {
  for (const box of boxesAlongSegment(map, start.x, start.z, end.x, end.z)) {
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

/** Altura do teste de caminho: acima de um degrau, abaixo de um caixote (que bloqueia o passo). */
const KNEE = FPS_PHYSICS.stepSize + 0.1;
/** Altura do piso sob o ponto, procurando de `y` + um degrau para baixo. O chão do mapa é 0. */
function floorAt(map: FpsMap, x: number, z: number, y: number): number {
  let best = 0;
  for (const box of boxesInRect(map, x, x, z, z)) {
    const top = box.y + box.height;
    if (top <= y + FPS_PHYSICS.stepSize + .05 && top > best && Math.abs(x - box.x) <= box.width / 2 && Math.abs(z - box.z) <= box.depth / 2) best = top;
  }
  return best;
}
/** Ponto onde um jogador cabe de pé: dentro do mapa, com piso sob os pés e fora de qualquer caixa mais alta que um degrau. */
function standable(map: FpsMap, p: Point): boolean {
  if (Math.abs(p.x) > map.halfSize - 1.2 || Math.abs(p.z) > map.halfSize - 1.2) return false;
  const y = p.y ?? 0;
  if (floorAt(map, p.x, p.z, y) < y - .6) return false; // beirada: cairia
  const r = FPS_PHYSICS.radius + 0.25;
  return !boxesInRect(map, p.x - r, p.x + r, p.z - r, p.z + r).some((box) => box.y < y + FPS_PHYSICS.standingHeight && box.y + box.height > y + FPS_PHYSICS.stepSize
    && Math.abs(p.x - box.x) < box.width / 2 + r && Math.abs(p.z - box.z) < box.depth / 2 + r);
}
/** Caminho reto livre na altura da cintura (e, de lado, com folga para o corpo), sem buraco no meio. */
function clearPath(map: FpsMap, from: Point, to: Point): boolean {
  const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz) || 1;
  const sideX = -dz / length * FPS_PHYSICS.radius, sideZ = dx / length * FPS_PHYSICS.radius;
  const y0 = (from.y ?? 0) + KNEE, y1 = (to.y ?? 0) + KNEE;
  if (![0, 1, -1].every((k) => fpsHasLineOfSight(
    { x: from.x + sideX * k, y: y0, z: from.z + sideZ * k }, { x: to.x + sideX * k, y: y1, z: to.z + sideZ * k }, map))) return false;
  // Em mapa de vários níveis, o trajeto precisa de piso o tempo todo (sem pular de uma laje).
  if (!from.y && !to.y) return true;
  for (let d = 1; d < length; d += 1) {
    const t = d / length, y = (from.y ?? 0) + ((to.y ?? 0) - (from.y ?? 0)) * t;
    if (floorAt(map, from.x + dx * t, from.z + dz * t, y + .6) < y - .8) return false;
  }
  return true;
}

/**
 * Cobertura: ponto alcançável em linha reta, a até 12 m, que o inimigo não enxerga nem
 * agachado. Prefere o mais perto e que não aproxime do inimigo.
 */
function findCover(map: FpsMap, self: Point, threat: { x: number; y: number; z: number }): Point | undefined {
  let best: Point | undefined, bestCost = Infinity;
  for (const radius of [3, 5.5, 8.5, 12]) {
    for (let k = 0; k < 16; k++) {
      const angle = k / 16 * Math.PI * 2;
      const p = { x: self.x + Math.cos(angle) * radius, y: self.y, z: self.z + Math.sin(angle) * radius };
      if (!standable(map, p) || !clearPath(map, self, p)) continue;
      if (fpsHasLineOfSight(threat, { x: p.x, y: (p.y ?? 0) + 1.0, z: p.z }, map)) continue;
      const closer = Math.hypot(threat.x - p.x, threat.z - p.z) < Math.hypot(threat.x - self.x, threat.z - self.z) ? 4 : 0;
      const cost = radius + closer;
      if (cost < bestCost) { bestCost = cost; best = p; }
    }
    if (best) return best;
  }
  return best;
}

const yawTo = (from: Point, to: Point) => Math.atan2(-(to.x - from.x), -(to.z - from.z));
/** Converte "andar até tal direção" em entrada relativa à mira (que pode olhar para outro lado). */
function moveInput(facingYaw: number, worldYaw: number, speed = 1): { forward: number; right: number } {
  const dirX = -Math.sin(worldYaw), dirZ = -Math.cos(worldYaw);
  return {
    forward: (dirX * -Math.sin(facingYaw) + dirZ * -Math.cos(facingYaw)) * speed,
    right: (dirX * Math.cos(facingYaw) + dirZ * -Math.sin(facingYaw)) * speed,
  };
}
/**
 * Waypoint mais próximo com caminho livre (volta à rota depois de caçar ou se esconder).
 * Se o bot já está em cima dele, devolve o seguinte no sentido da rota: senão ele chegaria,
 * daria meia-volta, a detecção de "preso" o mandaria de volta ao mesmo ponto, e assim sem fim.
 */
function nearestWaypoint(map: FpsMap, self: Point, step: 1 | -1 = 1): number {
  let best = 0, bestDistance = Infinity;
  map.waypoints.forEach((point, index) => {
    const climb = Math.abs((point.y ?? 0) - (self.y ?? 0));
    const distance = Math.hypot(point.x - self.x, point.z - self.z) + climb * 4;
    if (distance >= bestDistance) return;
    if (!clearPath(map, self, point)) { if (distance + 1000 < bestDistance) { bestDistance = distance + 1000; best = index; } return; }
    bestDistance = distance; best = index;
  });
  return bestDistance < 2.5 ? (best + step + map.waypoints.length) % map.waypoints.length : best;
}

/** Waypoint com caminho livre a partir do bot que mais aproxima do destino (um salto do grafo). */
function detour(map: FpsMap, self: Point, goal: Point): Point {
  let best: Point = goal, bestCost = Infinity;
  for (const point of map.waypoints) {
    if (Math.hypot(point.x - self.x, point.z - self.z) < 1.5) continue;
    const cost = Math.hypot(point.x - goal.x, point.z - goal.z);
    if (cost < bestCost && clearPath(map, self, point)) { bestCost = cost; best = point; }
  }
  return best;
}

export function advanceFpsBots(world: FpsWorld, players: FpsPlayer[], brains: Map<string, FpsBotBrain>, difficulty: FpsBotDifficulty, at = fpsNow()): void {
  const skill = tuning[difficulty];
  const map = world.map;
  for (const player of players) {
    if (!player.isBot) continue;
    const actor = world.actors.get(player.id), brain = brains.get(player.id);
    if (!actor || !brain) continue;
    // Morto: ao renascer recomeça a rota a partir de onde nasceu.
    if (!actor.alive) { brain.mode = "patrol"; brain.lastSeen = undefined; brain.cover = undefined; brain.waypoint = -1; brain.targetId = undefined; brain.command = undefined; continue; }
    // Pensar (visão, rota, mira) é caro e acontece a cada 100 ms; entre um pensamento e outro
    // o bot repete o último comando a cada tick, como um jogador segurando as teclas. Antes
    // ele mandava uma entrada só a cada 100 ms, e o servidor andava um passo em seis.
    if (at < brain.thinkAt) {
      if (brain.command) queueFpsInput(actor, { seq: ++brain.seq, input: { ...brain.command.input, jump: false }, pitch: brain.command.pitch }, at);
      continue;
    }
    brain.thinkAt = at + 100;
    if (brain.waypoint < 0) brain.waypoint = nearestWaypoint(map, { x: actor.body.x, y: actor.body.y, z: actor.body.z }, brain.routeStep);

    // Fase própria por bot, para o erro de mira não oscilar junto em todos eles.
    let phase = 0;
    for (let i = 0; i < player.id.length; i++) phase = (phase * 31 + player.id.charCodeAt(i)) % 997;
    const self = { x: actor.body.x, y: actor.body.y, z: actor.body.z };
    const eye = { x: actor.body.x, y: actor.body.y + eyeHeight(actor.body.crouched), z: actor.body.z };

    // ---------- percepção: visão, audição e dano ----------
    let target: FpsPlayer | undefined, targetActor: FpsActor | undefined, targetDistance = Infinity;
    for (const candidate of players) {
      if (candidate.id === player.id) continue;
      const other = world.actors.get(candidate.id);
      if (!other?.alive || other.team === actor.team) continue;
      const distance = Math.hypot(other.body.x - actor.body.x, other.body.z - actor.body.z);
      // Tiro ouvido por perto: guarda de onde veio, mesmo sem ver quem atirou.
      if (other.lastShotAt && at - other.lastShotAt < 400 && distance < skill.hearing && !brain.targetId)
        brain.lastSeen = { x: other.body.x, z: other.body.z, at };
      if (distance >= targetDistance) continue;
      const chest = { x: other.body.x, y: other.body.y + chestHeight(other.body.crouched), z: other.body.z };
      if (fpsHasLineOfSight(eye, chest, map)) { target = candidate; targetActor = other; targetDistance = distance; }
    }
    // Levou tiro de alguém que não vê: vira para lá.
    const damage = actor.lastDamage;
    if (damage && damage.eventId !== brain.lastHitEvent) {
      brain.lastHitEvent = damage.eventId;
      const attacker = world.actors.get(damage.by);
      if (attacker && !target) brain.lastSeen = { x: attacker.body.x, z: attacker.body.z, at };
    }

    const weapon = FPS_WEAPONS[actor.weapon];
    const ammo = actor.ammo[actor.weapon];
    const reloading = actor.reloadUntil > at;
    let yaw = actor.yaw, pitch = 0, forward = 0, right = 0, crouch = false, walk = false, jump = false;
    let moving = false;

    // ---------- decisão ----------
    const wantsCover = skill.retreat > 0 && (actor.health < skill.retreat || reloading || (ammo.magazine <= 0 && weapon.magazine > 0));
    if (target && targetActor) {
      brain.lastSeen = { x: targetActor.body.x, z: targetActor.body.z, at };
      if (wantsCover && brain.mode !== "cover") {
        const threatEye = { x: targetActor.body.x, y: targetActor.body.y + eyeHeight(targetActor.body.crouched), z: targetActor.body.z };
        const spot = findCover(map, self, threatEye);
        if (spot) { brain.mode = "cover"; brain.cover = spot; brain.coverUntil = at + 4500; }
      }
      if (brain.mode !== "cover") brain.mode = "engage";
    } else if (brain.mode === "engage") {
      brain.mode = brain.lastSeen ? "hunt" : "patrol";
    } else if (brain.mode === "patrol" && brain.lastSeen && at - brain.lastSeen.at < 1000) {
      brain.mode = "hunt";
    }

    // Recarrega e volta para a arma principal sempre que dá.
    const primary = actor.loadout.primary as FpsWeaponId;
    if (ammo.magazine <= 0 && weapon.magazine > 0 && !reloading) {
      if (ammo.reserve > 0) combatAction(world, players, player.id, { type: "reload" }, at);
      else if (actor.weapon !== "knife") combatAction(world, players, player.id, { type: "weapon", weapon: "knife" }, at);
    }

    if (brain.mode === "cover" && brain.cover) {
      // ---------- correndo para a cobertura ----------
      const there = Math.hypot(brain.cover.x - self.x, brain.cover.z - self.z) < 1;
      const watch = brain.lastSeen ?? brain.cover;
      yaw = yawTo(self, watch);
      if (!there) { ({ forward, right } = moveInput(yaw, yawTo(self, brain.cover))); moving = true; }
      else crouch = true;
      // Sai da cobertura quando recarregou (ou o tempo passou) e a vida não está crítica.
      const recovered = !reloading && ammo.magazine > weapon.magazine * 0.5;
      if ((there && recovered && actor.health >= skill.retreat * 0.6) || at > brain.coverUntil) {
        brain.mode = brain.lastSeen ? "hunt" : "patrol"; brain.cover = undefined;
      }
      if (ammo.magazine < weapon.magazine && ammo.reserve > 0 && !reloading && weapon.magazine) combatAction(world, players, player.id, { type: "reload" }, at);
      // Encurralado sem ponto melhor e com o inimigo à vista: revida mesmo assim.
      if (target && targetActor && there) aimAndShoot();
    } else if (brain.mode === "engage" && target && targetActor) {
      aimAndShoot();
    } else if (brain.mode === "hunt" && brain.lastSeen) {
      // ---------- caçada: vai até onde o inimigo estava, andando em silêncio se perto ----------
      const distance = Math.hypot(brain.lastSeen.x - self.x, brain.lastSeen.z - self.z);
      // Caminho direto bloqueado (muro, plataforma): vai pelo waypoint alcançável mais perto do alvo.
      const via = clearPath(map, self, brain.lastSeen) ? brain.lastSeen : detour(map, self, brain.lastSeen);
      yaw = yawTo(self, via);
      forward = 1; moving = true;
      walk = distance < 10 && skill.strafe;
      if (distance < 2 || at - brain.lastSeen.at > 7000) {
        // Chegou e não achou: segura o ângulo por um instante e volta à rota.
        brain.mode = "patrol"; brain.lastSeen = undefined;
        brain.watchUntil = at + 900; brain.watchYaw = yaw + Math.PI * (phase % 2 ? .5 : -.5);
        brain.waypoint = nearestWaypoint(map, self, brain.routeStep);
      }
      if (actor.weapon !== primary && actor.ammo[primary].magazine > 0) combatAction(world, players, player.id, { type: "weapon", weapon: primary }, at);
    } else {
      // ---------- patrulha ----------
      brain.mode = "patrol";
      brain.targetId = undefined;
      brain.burstLeft = skill.burst;
      const route = map.waypoints;
      let destination = route[brain.waypoint % route.length];
      // Chegou: em cima do ponto, ou perto dele com o caminho até o próximo já livre (sem cortar quina).
      const near = Math.hypot(destination.x - self.x, destination.z - self.z);
      const upcoming = route[(brain.waypoint + brain.routeStep + route.length) % route.length];
      if ((near < .9 || (near < 2.5 && clearPath(map, self, upcoming))) && Math.abs((destination.y ?? 0) - self.y) < 1.5) {
        brain.waypoint = (brain.waypoint + brain.routeStep + route.length) % route.length;
        destination = route[brain.waypoint];
        // De vez em quando para numa esquina e segura o ângulo da próxima rota, como um jogador faria.
        if ((phase + brain.waypoint) % 4 === 0 && skill.strafe) { brain.watchUntil = at + 1200; brain.watchYaw = yawTo(self, destination); }
      }
      if (at < brain.watchUntil) { yaw = brain.watchYaw + Math.sin((world.tick + phase) * .05) * .35; crouch = (phase % 3) === 0; }
      else { yaw = yawTo(self, destination); forward = .85; moving = true; }
      if (actor.weapon !== primary && actor.ammo[primary].magazine > 0) combatAction(world, players, player.id, { type: "weapon", weapon: primary }, at);
      if (ammo.magazine < weapon.magazine && ammo.reserve > 0 && !reloading && weapon.magazine) combatAction(world, players, player.id, { type: "reload" }, at);
    }

    // ---------- destravar: andando há um tempo sem sair do lugar, desvia de lado e pula ----------
    if (moving) {
      // Pular só na segunda tentativa: no ar quase não se acelera (física do CS), e pular
      // à toa deixaria o bot lento, o que dispararia a detecção de novo, num ciclo.
      if (at < brain.unstickUntil) { right = brain.unstickRight; forward = Math.min(forward, .4); jump = brain.stuckCount >= 2; }
      else if (at >= brain.stuckAt) {
        const stuck = brain.stuckAt > 0 && Math.hypot(self.x - brain.stuckX, self.z - brain.stuckZ) < .6;
        brain.stuckCount = stuck ? brain.stuckCount + 1 : 0;
        if (stuck) {
          brain.unstickUntil = at + 600; brain.unstickRight = (phase + world.tick) % 2 ? 1 : -1;
          // Preso de novo: desiste da caçada ou da cobertura e retoma a rota pelo ponto mais próximo.
          if (brain.stuckCount >= 3) {
            if (brain.mode !== "patrol") { brain.mode = "patrol"; brain.cover = undefined; brain.lastSeen = undefined; }
            brain.waypoint = nearestWaypoint(map, self, brain.routeStep);
            brain.stuckCount = 0;
          }
        }
        brain.stuckAt = at + 1500; brain.stuckX = self.x; brain.stuckZ = self.z;
      }
    } else { brain.stuckAt = 0; brain.stuckCount = 0; }

    const input: FpsInputPacket = { seq: ++brain.seq, input: { forward, right, yaw, jump, crouch, walk }, pitch };
    brain.command = { input: input.input, pitch };
    queueFpsInput(actor, input, at);

    /** Mira, compensa o recuo e dispara em rajadas; entre elas, passo de lado (A-D) para não ser alvo fácil. */
    function aimAndShoot(): void {
      if (!target || !targetActor || !actor || !brain) return;
      if (brain.targetId !== target.id) { brain.targetId = target.id; brain.reactionAt = at + skill.reaction; brain.burstLeft = skill.burst; }
      const dx = targetActor.body.x - actor.body.x, dz = targetActor.body.z - actor.body.z;
      const dy = targetActor.body.y + chestHeight(targetActor.body.crouched) - eye.y;
      const distance = Math.max(.01, Math.hypot(dx, dz));
      const aimYaw = Math.atan2(-dx, -dz);
      const aimPitch = Math.atan2(dy, distance);
      const engaging = at >= brain.reactionAt;
      const melee = actor.weapon === "knife";
      // Alcance efetivo: além dele o bot avança em vez de esvaziar o pente em alvo que não acerta.
      const canShoot = engaging && (melee ? distance < 1.8 : targetDistance < Math.min(weapon.range * .82, skill.engageRange));

      const compensation = recoilAt(actor.weapon, nextShotIndex(actor.weapon, actor, at));
      const noise = Math.sin((world.tick + phase) * .73) * skill.aimError;
      yaw = aimYaw - compensation.yaw * skill.compensation + noise;
      pitch = aimPitch - compensation.pitch * skill.compensation + noise * .45;

      if (!canShoot) {
        // Fora de alcance (ou de faca): avança na direção do alvo ziguezagueando.
        ({ forward, right } = moveInput(yaw, aimYaw));
        right += (Math.floor((world.tick + phase) / 40) % 2 ? .5 : -.5);
        moving = true;
        return;
      }
      // Na pausa entre rajadas: passo de lado nos primeiros 60% e freia no resto, para o
      // primeiro tiro da rajada seguinte sair parado (o contra-strafe do jogador).
      const pausing = at < brain.holdUntil;
      if (pausing && skill.strafe && actor.weapon !== "awp") {
        const remaining = (brain.holdUntil - at) / skill.pause;
        if (remaining > .4) right = brain.strafe;
      } else if (targetDistance > 18 || actor.weapon === "awp") { crouch = true; walk = true; }
      else walk = true;

      if (!pausing && at >= brain.fireAt && horizontalSpeed(actor.body) < 1.2 && (ammo.magazine > 0 || melee) && !reloading) {
        // Só atira parado de verdade: evita gastar o pente no cone de corrida.
        const shot: FpsCombatAction = melee
          ? { type: "fire", seq: ++brain.combatSeq, yaw, pitch, heavy: true }
          : { type: "fire", seq: ++brain.combatSeq, yaw, pitch };
        combatAction(world, players, player.id, shot, at);
        brain.fireAt = at + weapon.fireMs;
        if (--brain.burstLeft <= 0) { brain.burstLeft = skill.burst; brain.holdUntil = at + skill.pause; brain.strafe = brain.strafe === 1 ? -1 : 1; }
      }
    }
  }
}
