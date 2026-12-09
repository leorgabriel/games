import { ACTIVE_MAP } from "./map.js";
import { stepBody, type FpsBody } from "./movement.js";
import type { FpsInputPacket, FpsSnapshotPlayer } from "./types.js";

export function reconcileBody(authoritative: FpsBody, lastSeq: number, pending: FpsInputPacket[]): { body: FpsBody; pending: FpsInputPacket[] } {
  const remaining = pending.filter((packet) => packet.seq > lastSeq);
  let body = { ...authoritative };
  for (const packet of remaining) body = stepBody(body, packet.input, ACTIVE_MAP);
  return { body, pending: remaining };
}

export function interpolatePlayer(a: FpsSnapshotPlayer, b: FpsSnapshotPlayer, fraction: number): FpsSnapshotPlayer {
  const t = Math.max(0, Math.min(1, fraction));
  const yawDelta = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return { ...b, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
    yaw: a.yaw + yawDelta * t, pitch: a.pitch + (b.pitch - a.pitch) * t, crouched: t < .5 ? a.crouched : b.crouched };
}
