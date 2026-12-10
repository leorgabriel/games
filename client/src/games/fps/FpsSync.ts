import type { Socket } from "socket.io-client";
import { ACTIVE_MAP, type FpsMap, type FpsTeam } from "../../../../games/fps/shared/map";
import { initialBody, stepBody, type FpsBody, type FpsInput } from "../../../../games/fps/shared/movement";
import { interpolatePlayer, reconcileBody } from "../../../../games/fps/shared/sync";
import type { FpsInputPacket, FpsSnapshot, FpsSnapshotPlayer } from "../../../../games/fps/shared/types";

type Sample = { received: number; player: FpsSnapshotPlayer };

export class FpsSync {
  body: FpsBody;
  ready = false;
  visualX = 0;
  visualY = 0;
  visualZ = 0;
  private seq = 0;
  private lastTick = -1;
  private pending: FpsInputPacket[] = [];
  private remotes = new Map<string, Sample[]>();

  constructor(readonly myId: string, spawnIndex: number, readonly map: FpsMap = ACTIVE_MAP, team?: FpsTeam) {
    const spots = team ? map.spawns.filter((spawn) => spawn.team === team) : map.spawns;
    const list = spots.length ? spots : map.spawns;
    const spawn = list[spawnIndex % list.length];
    this.body = initialBody(spawn.x, spawn.z, spawn.y);
  }

  resetConnection(): void {
    this.seq = 0;
    this.pending = [];
    this.ready = false;
    this.lastTick = -1;
    this.remotes.clear();
    this.visualX = this.visualY = this.visualZ = 0;
  }

  step(input: FpsInput, pitch: number, socket: Socket | null): void {
    if (!this.ready || !socket?.connected) return;
    const packet: FpsInputPacket = { seq: ++this.seq, input, pitch };
    this.pending.push(packet);
    // 60 entradas representam no máximo um segundo de previsão durante um pico de rede.
    if (this.pending.length > 60) this.pending.shift();
    this.body = stepBody(this.body, input, this.map);
    socket.emit("input", packet);
  }

  receive(snapshot: FpsSnapshot, received = performance.now()): void {
    if (snapshot.tick <= this.lastTick) return;
    this.lastTick = snapshot.tick;
    const predicted = this.body;
    const result = reconcileBody(snapshot.self.body, snapshot.self.lastSeq, this.pending, this.map);
    this.body = result.body;
    this.pending = result.pending;
    this.seq = Math.max(this.seq, snapshot.self.lastSeq);
    const dx = predicted.x - this.body.x; const dy = predicted.y - this.body.y; const dz = predicted.z - this.body.z;
    if (Math.hypot(dx, dy, dz) < 1.5) { this.visualX += dx; this.visualY += dy; this.visualZ += dz; }
    else this.visualX = this.visualY = this.visualZ = 0;
    this.ready = true;
    const ids = new Set<string>();
    for (const player of snapshot.players) {
      if (player.id === this.myId) continue;
      ids.add(player.id);
      const samples = this.remotes.get(player.id) ?? [];
      samples.push({ received, player });
      if (samples.length > 8) samples.shift();
      this.remotes.set(player.id, samples);
    }
    for (const id of this.remotes.keys()) if (!ids.has(id)) this.remotes.delete(id);
  }

  smoothVisual(deltaSeconds: number): void {
    const retain = Math.exp(-12 * Math.min(deltaSeconds, .1));
    this.visualX *= retain; this.visualY *= retain; this.visualZ *= retain;
  }

  remoteIds(): IterableIterator<string> { return this.remotes.keys(); }

  remotePlayer(id: string, now = performance.now()): FpsSnapshotPlayer | null {
    const samples = this.remotes.get(id);
    if (!samples?.length) return null;
    const target = now - 100;
    if (target <= samples[0].received) return samples[0].player;
    for (let i = 1; i < samples.length; i++) {
      if (target <= samples[i].received) {
        const before = samples[i - 1]; const after = samples[i];
        return interpolatePlayer(before.player, after.player, (target - before.received) / Math.max(1, after.received - before.received));
      }
    }
    return samples[samples.length - 1].player;
  }
}
