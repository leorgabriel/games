import type { FpsMap, FpsBox } from "./map.js";

export const FPS_PHYSICS = {
  radius: 0.34,
  standingHeight: 1.72,
  crouchingHeight: 1.08,
  eyeStanding: 1.58,
  eyeCrouching: 0.96,
  runSpeed: 6.2,
  walkSpeed: 3.2,
  crouchSpeed: 2.55,
  groundAcceleration: 38,
  airAcceleration: 8,
  jumpSpeed: 7.5,
  gravity: 22,
  tickSeconds: 1 / 60,
} as const;

export type FpsInput = { forward: number; right: number; yaw: number; jump: boolean; crouch: boolean; walk: boolean };
export type FpsBody = { x: number; y: number; z: number; vx: number; vy: number; vz: number; grounded: boolean; crouched: boolean };

export function initialBody(x: number, z: number): FpsBody {
  return { x, y: 0, z, vx: 0, vy: 0, vz: 0, grounded: true, crouched: false };
}

function limits(box: FpsBox) {
  return { minX: box.x - box.width / 2, maxX: box.x + box.width / 2, minY: box.y, maxY: box.y + box.height, minZ: box.z - box.depth / 2, maxZ: box.z + box.depth / 2 };
}

function overlaps(a0: number, a1: number, b0: number, b1: number): boolean { return a0 < b1 - 1e-5 && a1 > b0 + 1e-5; }

function canStand(body: FpsBody, map: FpsMap): boolean {
  const r = FPS_PHYSICS.radius;
  return !map.boxes.some((box) => { const b = limits(box); return overlaps(body.x - r, body.x + r, b.minX, b.maxX) && overlaps(body.z - r, body.z + r, b.minZ, b.maxZ) && overlaps(body.y + FPS_PHYSICS.crouchingHeight, body.y + FPS_PHYSICS.standingHeight, b.minY, b.maxY); });
}

/** Uma etapa fixa de movimento; usada tanto pela previsão local quanto pela autoridade futura. */
export function stepBody(body: FpsBody, input: FpsInput, map: FpsMap, dt = FPS_PHYSICS.tickSeconds): FpsBody {
  const p = FPS_PHYSICS;
  const t = Math.max(0, Math.min(dt, 1 / 30));
  const next = { ...body };
  next.crouched = input.crouch || (body.crouched && !canStand(body, map));
  const height = next.crouched ? p.crouchingHeight : p.standingHeight;
  const speed = next.crouched ? p.crouchSpeed : input.walk ? p.walkSpeed : p.runSpeed;
  let forward = Math.max(-1, Math.min(1, input.forward));
  let right = Math.max(-1, Math.min(1, input.right));
  const magnitude = Math.hypot(forward, right);
  if (magnitude > 1) { forward /= magnitude; right /= magnitude; }
  const yaw = Number.isFinite(input.yaw) ? input.yaw : 0;
  const targetX = (-Math.sin(yaw) * forward + Math.cos(yaw) * right) * speed;
  const targetZ = (-Math.cos(yaw) * forward - Math.sin(yaw) * right) * speed;
  const change = (next.grounded ? p.groundAcceleration : p.airAcceleration) * t;
  const deltaX = targetX - next.vx;
  const deltaZ = targetZ - next.vz;
  const deltaLength = Math.hypot(deltaX, deltaZ);
  const scale = deltaLength > change ? change / deltaLength : 1;
  next.vx += deltaX * scale;
  next.vz += deltaZ * scale;
  if (input.jump && next.grounded && !next.crouched) { next.vy = p.jumpSpeed; next.grounded = false; }
  else next.vy -= p.gravity * t;
  const r = p.radius;
  const horizontalHit = (b: ReturnType<typeof limits>) => overlaps(next.y, next.y + height, b.minY, b.maxY);
  const oldX = next.x;
  next.x += next.vx * t;
  for (const box of map.boxes) { const b = limits(box); if (!horizontalHit(b) || !overlaps(next.z - r, next.z + r, b.minZ, b.maxZ) || !overlaps(next.x - r, next.x + r, b.minX, b.maxX)) continue;
    next.x = next.vx > 0 && oldX + r <= b.minX + 1e-4 ? b.minX - r : next.vx < 0 && oldX - r >= b.maxX - 1e-4 ? b.maxX + r : oldX; next.vx = 0;
  }
  const oldZ = next.z;
  next.z += next.vz * t;
  for (const box of map.boxes) { const b = limits(box); if (!horizontalHit(b) || !overlaps(next.x - r, next.x + r, b.minX, b.maxX) || !overlaps(next.z - r, next.z + r, b.minZ, b.maxZ)) continue;
    next.z = next.vz > 0 && oldZ + r <= b.minZ + 1e-4 ? b.minZ - r : next.vz < 0 && oldZ - r >= b.maxZ - 1e-4 ? b.maxZ + r : oldZ; next.vz = 0;
  }
  const oldY = next.y;
  next.y += next.vy * t;
  next.grounded = false;
  if (next.y <= 0) { next.y = 0; next.vy = 0; next.grounded = true; }
  for (const box of map.boxes) { const b = limits(box); if (!overlaps(next.x - r, next.x + r, b.minX, b.maxX) || !overlaps(next.z - r, next.z + r, b.minZ, b.maxZ)) continue;
    if (next.vy <= 0 && oldY >= b.maxY - 1e-4 && next.y <= b.maxY) { next.y = b.maxY; next.vy = 0; next.grounded = true; }
    else if (next.vy > 0 && oldY + height <= b.minY + 1e-4 && next.y + height >= b.minY) { next.y = b.minY - height; next.vy = 0; }
  }
  return next;
}
