import { ACTIVE_MAP, type FpsMap } from "./map.js";
import { copyBody, initialBody, stepBodyInto, type FpsBody } from "./movement.js";
import type { FpsInputPacket, FpsSnapshotPlayer } from "./types.js";

/**
 * Reaplica sobre o corpo autoritativo as entradas que o servidor ainda não confirmou.
 * O passo é feito no lugar: nenhum corpo é criado por entrada reaplicada.
 */
export function reconcileBody(authoritative: FpsBody, lastSeq: number, pending: FpsInputPacket[], map: FpsMap = ACTIVE_MAP, out: FpsBody = initialBody(0, 0)): { body: FpsBody; pending: FpsInputPacket[] } {
  let keep = 0;
  for (const packet of pending) if (packet.seq > lastSeq) pending[keep++] = packet;
  pending.length = keep;
  const body = copyBody(out, authoritative);
  for (const packet of pending) stepBodyInto(body, body, packet.input, map);
  return { body, pending };
}

const lerpAngle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/**
 * Pose entre dois estados recebidos. Com `out` reaproveita o objeto (o laço de render chama
 * isto para cada jogador a cada quadro). Frações acima de 1 extrapolam pela velocidade de `b`
 * até `extrapolateSeconds` (o chamador limita o tempo).
 */
export function interpolatePlayer(a: FpsSnapshotPlayer, b: FpsSnapshotPlayer, fraction: number, out?: FpsSnapshotPlayer): FpsSnapshotPlayer {
  const t = Math.max(0, Math.min(1, fraction));
  const result = out ?? { ...b };
  if (out) Object.assign(out, b);
  result.x = a.x + (b.x - a.x) * t; result.y = a.y + (b.y - a.y) * t; result.z = a.z + (b.z - a.z) * t;
  result.vx = a.vx + (b.vx - a.vx) * t; result.vy = a.vy + (b.vy - a.vy) * t; result.vz = a.vz + (b.vz - a.vz) * t;
  result.yaw = lerpAngle(a.yaw, b.yaw, t); result.pitch = a.pitch + (b.pitch - a.pitch) * t;
  result.crouched = t < .5 ? a.crouched : b.crouched;
  result.grounded = t < .5 ? a.grounded : b.grounded;
  return result;
}

/** Avança a pose pela velocidade (sem colisão): só para cobrir um atraso curto de pacote. */
export function extrapolatePlayer(from: FpsSnapshotPlayer, seconds: number, out: FpsSnapshotPlayer): FpsSnapshotPlayer {
  Object.assign(out, from);
  out.x = from.x + from.vx * seconds;
  out.z = from.z + from.vz * seconds;
  // Na vertical só sobe/desce no ar, e nunca abaixo do chão.
  out.y = from.grounded ? from.y : Math.max(0, from.y + from.vy * seconds);
  return out;
}
