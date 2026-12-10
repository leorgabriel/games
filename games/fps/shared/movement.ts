import type { FpsMap, FpsBox } from "./map.js";
import { mapNear } from "./mapIndex.js";

/** Olhar para cima/baixo vai até 89°, como `cl_pitchup`/`cl_pitchdown` do Source. */
export const FPS_MAX_PITCH = 89 * Math.PI / 180;

/**
 * Constantes do movimento do Counter-Strike 1.6, convertidas de unidades Half-Life
 * (1 unidade = 0,0254 m). O valor original vem no comentário para facilitar a calibragem:
 * mexer aqui é o jeito de ajustar a sensação do jogo sem reescrever a física.
 */
export const FPS_PHYSICS = {
  radius: 0.4064, //  16 u · meia largura da caixa do jogador
  standingHeight: 1.8288, //  72 u
  crouchingHeight: 0.9144, //  36 u
  eyeStanding: 1.6256, //  64 u · altura do olho em pé
  eyeCrouching: 0.762, //  30 u · altura do olho agachado
  maxSpeed: 6.35, // 250 u/s · velocidade de corrida
  walkSpeed: 3.302, // 130 u/s · andando com Shift (52% da corrida)
  crouchSpeed: 2.1146, //  83 u/s · agachado (33% da corrida)
  stopSpeed: 1.905, //  75 u/s · piso do atrito, responsável pelo counter-strafe
  friction: 4, // sv_friction
  accelerate: 5, // sv_accelerate
  airAccelerate: 10, // sv_airaccelerate
  airWishClamp: 0.762, //  30 u/s · limite do desejo no ar; é o que habilita o air-strafe
  jumpSpeed: 6.8156, // 268 u/s · salto de 45 u (1,14 m) de altura
  gravity: 20.32, // 800 u/s²
  maxVelocity: 50.8, // 2000 u/s · trava de segurança do sv_maxvelocity
  stepSize: 0.4572, //  18 u · degrau que se sobe sem pular
  tickSeconds: 1 / 60,
  /** Tempo da descida/subida do olho ao agachar. A caixa muda na hora; só a vista é suave. */
  duckSeconds: 0.22,
  /** Queda (m/s) a partir da qual o pouso sacode a câmera; abaixo disso o pouso é limpo. */
  landSpeed: 4.5,
} as const;

/** Altura do olho com o agachamento em andamento (0 de pé, 1 agachado). */
export const eyeHeight = (duck: number): number =>
  FPS_PHYSICS.eyeStanding + (FPS_PHYSICS.eyeCrouching - FPS_PHYSICS.eyeStanding) * Math.max(0, Math.min(1, duck));

export type FpsInput = { forward: number; right: number; yaw: number; jump: boolean; crouch: boolean; walk: boolean };
export type FpsBody = { x: number; y: number; z: number; vx: number; vy: number; vz: number; grounded: boolean; crouched: boolean };

/** `y` é a altura do piso do ponto de surgimento (0 no chão). */
export function initialBody(x: number, z: number, y = 0): FpsBody {
  return { x, y, z, vx: 0, vy: 0, vz: 0, grounded: true, crouched: false };
}

function limits(box: FpsBox) {
  return { minX: box.x - box.width / 2, maxX: box.x + box.width / 2, minY: box.y, maxY: box.y + box.height, minZ: box.z - box.depth / 2, maxZ: box.z + box.depth / 2 };
}

function overlaps(a0: number, a1: number, b0: number, b1: number): boolean { return a0 < b1 - 1e-5 && a1 > b0 + 1e-5; }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** O jogador cabe de pé nesta posição? Usado para não levantar sob um teto baixo. */
function canStand(body: FpsBody, map: FpsMap): boolean {
  const r = FPS_PHYSICS.radius;
  return !map.boxes.some((box) => { const b = limits(box); return overlaps(body.x - r, body.x + r, b.minX, b.maxX) && overlaps(body.z - r, body.z + r, b.minZ, b.maxZ) && overlaps(body.y + FPS_PHYSICS.crouchingHeight, body.y + FPS_PHYSICS.standingHeight, b.minY, b.maxY); });
}

/** A caixa do jogador nesta posição cruza alguma geometria sólida? */
function blockedAt(x: number, y: number, z: number, height: number, map: FpsMap): boolean {
  const r = FPS_PHYSICS.radius;
  return map.boxes.some((box) => { const b = limits(box); return overlaps(x - r, x + r, b.minX, b.maxX) && overlaps(z - r, z + r, b.minZ, b.maxZ) && overlaps(y, y + height, b.minY, b.maxY); });
}

/** Altura da superfície mais alta sob a posição, no máximo `maxY`. O chão do mapa é 0. */
function supportHeight(x: number, z: number, maxY: number, map: FpsMap): number {
  const r = FPS_PHYSICS.radius;
  let best = 0;
  for (const box of map.boxes) {
    const b = limits(box);
    if (!overlaps(x - r, x + r, b.minX, b.maxX) || !overlaps(z - r, z + r, b.minZ, b.maxZ)) continue;
    if (b.maxY <= maxY + 1e-6 && b.maxY > best) best = b.maxY;
  }
  return best;
}

/** PM_Friction: só no chão, e com piso `stopSpeed` — é o que faz o counter-strafe parar rápido. */
function applyFriction(body: FpsBody, t: number): void {
  const p = FPS_PHYSICS;
  const speed = Math.hypot(body.vx, body.vz);
  if (speed < 0.1) { body.vx = 0; body.vz = 0; return; }
  const control = Math.max(speed, p.stopSpeed);
  const drop = control * p.friction * t;
  const scale = Math.max(0, speed - drop) / speed;
  body.vx *= scale; body.vz *= scale;
}

/**
 * PM_Accelerate / PM_AirAccelerate. No ar o desejo é limitado a `airWishClamp` para o
 * cálculo da sobra, mas a aceleração usa o desejo cheio: essa assimetria é exatamente
 * o que permite ganhar velocidade girando o mouse no ar (air-strafe) e, com ela, o bunny hop.
 */
function accelerate(body: FpsBody, dirX: number, dirZ: number, wishSpeed: number, accel: number, t: number, wishClamp: number): void {
  const capped = Math.min(wishSpeed, wishClamp);
  const current = body.vx * dirX + body.vz * dirZ;
  const add = capped - current;
  if (add <= 0) return;
  const accelSpeed = Math.min(accel * wishSpeed * t, add);
  body.vx += accelSpeed * dirX;
  body.vz += accelSpeed * dirZ;
}

/** Resolve o deslocamento horizontal eixo a eixo, informando se algum eixo foi barrado. */
function slideHorizontal(body: FpsBody, dx: number, dz: number, height: number, map: FpsMap): boolean {
  const r = FPS_PHYSICS.radius;
  let blocked = false;
  const hitsHeight = (b: ReturnType<typeof limits>) => overlaps(body.y, body.y + height, b.minY, b.maxY);
  const oldX = body.x;
  body.x += dx;
  for (const box of map.boxes) {
    const b = limits(box);
    if (!hitsHeight(b) || !overlaps(body.z - r, body.z + r, b.minZ, b.maxZ) || !overlaps(body.x - r, body.x + r, b.minX, b.maxX)) continue;
    body.x = dx > 0 && oldX + r <= b.minX + 1e-4 ? b.minX - r : dx < 0 && oldX - r >= b.maxX - 1e-4 ? b.maxX + r : oldX;
    body.vx = 0; blocked = true;
  }
  const oldZ = body.z;
  body.z += dz;
  for (const box of map.boxes) {
    const b = limits(box);
    if (!hitsHeight(b) || !overlaps(body.x - r, body.x + r, b.minX, b.maxX) || !overlaps(body.z - r, body.z + r, b.minZ, b.maxZ)) continue;
    body.z = dz > 0 && oldZ + r <= b.minZ + 1e-4 ? b.minZ - r : dz < 0 && oldZ - r >= b.maxZ - 1e-4 ? b.maxZ + r : oldZ;
    body.vz = 0; blocked = true;
  }
  return blocked;
}

/**
 * Um passo fixo de movimento, na ordem do PM_PlayerMove do GoldSrc: agachar, atrito,
 * salto, aceleração, gravidade e por fim colisão com tentativa de subir degrau.
 * A mesma função roda no servidor (autoridade) e no cliente (previsão).
 */
export function stepBody(body: FpsBody, input: FpsInput, fullMap: FpsMap, dt = FPS_PHYSICS.tickSeconds): FpsBody {
  const p = FPS_PHYSICS;
  // Num passo o corpo anda no máximo maxVelocity·(1/30) por eixo: só as caixas por perto importam.
  const map = mapNear(fullMap, body.x, body.z, p.radius + p.maxVelocity / 30 * 1.5 + .5);
  const t = Math.max(0, Math.min(dt, 1 / 30));
  const next = { ...body };

  next.crouched = input.crouch || (body.crouched && !canStand(body, map));
  const height = next.crouched ? p.crouchingHeight : p.standingHeight;

  let forward = clamp(Number.isFinite(input.forward) ? input.forward : 0, -1, 1);
  let right = clamp(Number.isFinite(input.right) ? input.right : 0, -1, 1);
  const magnitude = Math.hypot(forward, right);
  if (magnitude > 1) { forward /= magnitude; right /= magnitude; }
  const yaw = Number.isFinite(input.yaw) ? input.yaw : 0;
  const topSpeed = next.crouched ? p.crouchSpeed : input.walk ? p.walkSpeed : p.maxSpeed;
  const wishX = -Math.sin(yaw) * forward + Math.cos(yaw) * right;
  const wishZ = -Math.cos(yaw) * forward - Math.sin(yaw) * right;
  const wishLength = Math.hypot(wishX, wishZ);
  const wishSpeed = topSpeed * Math.min(1, wishLength);

  if (next.grounded) applyFriction(next, t);

  // Pular agachado é permitido (o crouch-jump do 1.6, que é como se sobe em caixote alto):
  // a caixa menor já está valendo, então o salto leva os pés mais alto que o normal.
  const jumped = input.jump && next.grounded;
  if (jumped) { next.vy = p.jumpSpeed; next.grounded = false; }

  if (wishLength > 1e-6 && wishSpeed > 0) {
    accelerate(next, wishX / wishLength, wishZ / wishLength, wishSpeed,
      next.grounded ? p.accelerate : p.airAccelerate, t, next.grounded ? Infinity : p.airWishClamp);
  }

  if (!jumped) next.vy -= p.gravity * t;
  next.vx = clamp(next.vx, -p.maxVelocity, p.maxVelocity);
  next.vy = clamp(next.vy, -p.maxVelocity, p.maxVelocity);
  next.vz = clamp(next.vz, -p.maxVelocity, p.maxVelocity);

  const startX = next.x, startZ = next.z, startY = next.y;
  const startVx = next.vx, startVz = next.vz;
  const deltaX = next.vx * t, deltaZ = next.vz * t;
  const blocked = slideHorizontal(next, deltaX, deltaZ, height, map);

  // PM_StepUp: barrado no chão, tenta o mesmo deslocamento um degrau acima e desce no apoio.
  if (blocked && next.grounded) {
    const liftedY = startY + p.stepSize;
    if (!blockedAt(startX, liftedY, startZ, height, map)) {
      const lifted: FpsBody = { ...next, x: startX, z: startZ, y: liftedY, vx: startVx, vz: startVz };
      slideHorizontal(lifted, deltaX, deltaZ, height, map);
      const support = supportHeight(lifted.x, lifted.z, liftedY, map);
      const climbed = support - startY;
      if (climbed > 1e-4 && climbed <= p.stepSize + 1e-6 && !blockedAt(lifted.x, support, lifted.z, height, map)) {
        next.x = lifted.x; next.z = lifted.z; next.y = support;
        next.vx = startVx; next.vz = startVz; next.grounded = true;
      }
    }
  }

  const oldY = next.y;
  next.y += next.vy * t;
  next.grounded = false;
  if (next.y <= 0) { next.y = 0; next.vy = 0; next.grounded = true; }
  const r = p.radius;
  for (const box of map.boxes) {
    const b = limits(box);
    if (!overlaps(next.x - r, next.x + r, b.minX, b.maxX) || !overlaps(next.z - r, next.z + r, b.minZ, b.maxZ)) continue;
    if (next.vy <= 0 && oldY >= b.maxY - 1e-4 && next.y <= b.maxY) { next.y = b.maxY; next.vy = 0; next.grounded = true; }
    else if (next.vy > 0 && oldY + height <= b.minY + 1e-4 && next.y + height >= b.minY) { next.y = b.minY - height; next.vy = 0; }
  }
  return next;
}

/** Velocidade horizontal, usada pelo cone de imprecisão e pelo volume dos passos. */
export const horizontalSpeed = (body: FpsBody): number => Math.hypot(body.vx, body.vz);
