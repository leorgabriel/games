import type { Socket } from "socket.io-client";
import { ACTIVE_MAP, type FpsMap, type FpsTeam } from "../../../../games/fps/shared/map";
import { copyBody, initialBody, stepBodyInto, type FpsBody, type FpsInput } from "../../../../games/fps/shared/movement";
import { extrapolatePlayer, interpolatePlayer, reconcileBody } from "../../../../games/fps/shared/sync";
import type { FpsInputPacket, FpsRosterEntry, FpsSnapshot, FpsSnapshotPlayer } from "../../../../games/fps/shared/types";
import { NetClock } from "./netClock";

type Sample = { at: number; player: FpsSnapshotPlayer };

/** Extrapolação máxima de um jogador remoto quando o próximo snapshot atrasa. */
const MAX_EXTRAPOLATION_MS = 100;
/** Histórico guardado por jogador remoto (o atraso de interpolação nunca passa de 100 ms). */
const KEEP_MS = 1000;

/**
 * Rede do lado do cliente: previsão do próprio corpo, reconciliação com o servidor e
 * interpolação dos outros jogadores no relógio do servidor.
 *
 * - Previsão: cada passo fixo (1/60 s) guarda o corpo anterior em `prevBody`; a câmera é
 *   desenhada em `renderBody(alpha)`, entre os dois, com `alpha` = sobra do acumulador. Assim o
 *   movimento fica liso em monitores de 75/144/240 Hz, em vez de andar em degraus de 60 Hz.
 * - Reconciliação: o snapshot traz o corpo autoritativo e a última entrada processada; as
 *   entradas posteriores são reaplicadas e a diferença vira um deslocamento visual que some
 *   em ~0,1 s (`smoothVisual`), sem tranco na câmera.
 * - Remotos: guardados pelo `at` do servidor (não pela hora de chegada) e desenhados em
 *   `clock.renderTime()`, com extrapolação curta pela velocidade quando falta pacote.
 */
export class FpsSync {
  body: FpsBody;
  /** Corpo antes do último passo da previsão (interpolação de render). */
  prevBody: FpsBody;
  ready = false;
  /** Vivo segundo o último snapshot: morto não prevê nem manda entrada. */
  alive = true;
  visualX = 0;
  visualY = 0;
  visualZ = 0;
  /** Nome, cor, time e estatísticas por id; o servidor só manda quando muda. */
  readonly roster = new Map<string, FpsRosterEntry>();
  private seq = 0;
  private lastTick = -1;
  private pending: FpsInputPacket[] = [];
  private remotes = new Map<string, Sample[]>();
  private poses = new Map<string, FpsSnapshotPlayer>();
  private predicted = initialBody(0, 0);
  private reconciled = initialBody(0, 0);

  constructor(readonly myId: string, readonly map: FpsMap = ACTIVE_MAP, team?: FpsTeam, readonly clock = new NetClock()) {
    const spots = team ? map.spawns.filter((spawn) => spawn.team === team) : map.spawns;
    const spawn = (spots.length ? spots : map.spawns)[0];
    this.body = initialBody(spawn.x, spawn.z, spawn.y);
    this.prevBody = { ...this.body };
  }

  resetConnection(): void {
    this.seq = 0;
    this.pending = [];
    this.ready = false;
    this.lastTick = -1;
    this.remotes.clear();
    this.roster.clear();
    this.clock.reset();
    this.visualX = this.visualY = this.visualZ = 0;
  }

  /** Um passo da previsão. Devolve false quando não previu (sem conexão, antes do 1º snapshot ou morto). */
  step(input: FpsInput, pitch: number, socket: Socket | null): boolean {
    copyBody(this.prevBody, this.body);
    if (!this.ready || !this.alive || !socket?.connected) return false;
    const packet: FpsInputPacket = { seq: ++this.seq, input, pitch };
    this.pending.push(packet);
    // 60 entradas representam no máximo um segundo de previsão durante um pico de rede.
    if (this.pending.length > 60) this.pending.shift();
    stepBodyInto(this.body, this.body, input, this.map);
    socket.emit("input", packet);
    return true;
  }

  /** Sem passo neste tick (contagem, pausa de rede): a câmera para no corpo atual. */
  hold(): void { copyBody(this.prevBody, this.body); }

  /** Corpo para a câmera: entre o passo anterior e o atual, mais a correção visual pendente. */
  renderBody(alpha: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const t = Math.max(0, Math.min(1, alpha));
    out.x = this.prevBody.x + (this.body.x - this.prevBody.x) * t + this.visualX;
    out.y = this.prevBody.y + (this.body.y - this.prevBody.y) * t + this.visualY;
    out.z = this.prevBody.z + (this.body.z - this.prevBody.z) * t + this.visualZ;
    return out;
  }

  receive(snapshot: FpsSnapshot, received = performance.now()): void {
    if (snapshot.tick <= this.lastTick) return;
    this.lastTick = snapshot.tick;
    this.clock.observe(snapshot.at, received);
    if (snapshot.roster) {
      this.roster.clear();
      for (const entry of snapshot.roster) this.roster.set(entry.id, entry);
    }
    const wasAlive = this.alive;
    this.alive = snapshot.combat.alive;
    if (!this.ready || !this.alive || !wasAlive) {
      // Primeiro snapshot, morto ou recém-renascido: nada a reconciliar, o servidor manda.
      this.pending = [];
      copyBody(this.body, snapshot.self.body);
      copyBody(this.prevBody, this.body);
      this.visualX = this.visualY = this.visualZ = 0;
    } else {
      copyBody(this.predicted, this.body);
      const result = reconcileBody(snapshot.self.body, snapshot.self.lastSeq, this.pending, this.map, this.reconciled);
      copyBody(this.body, result.body);
      this.pending = result.pending;
      const dx = this.predicted.x - this.body.x, dy = this.predicted.y - this.body.y, dz = this.predicted.z - this.body.z;
      if (Math.hypot(dx, dy, dz) < 1.5) {
        // A diferença vira deslocamento visual; o corpo anterior anda junto para a interpolação
        // de render continuar entre os mesmos pontos de tela.
        this.visualX += dx; this.visualY += dy; this.visualZ += dz;
        this.prevBody.x -= dx; this.prevBody.y -= dy; this.prevBody.z -= dz;
      } else {
        this.visualX = this.visualY = this.visualZ = 0;
        copyBody(this.prevBody, this.body);
      }
    }
    this.seq = Math.max(this.seq, snapshot.self.lastSeq);
    this.ready = true;
    const ids = new Set<string>();
    for (const player of snapshot.players) {
      if (player.id === this.myId) continue;
      ids.add(player.id);
      let samples = this.remotes.get(player.id);
      if (!samples) { samples = []; this.remotes.set(player.id, samples); }
      samples.push({ at: snapshot.at, player });
      while (samples.length > 2 && (snapshot.at - samples[0].at > KEEP_MS || samples.length > 90)) samples.shift();
    }
    for (const id of this.remotes.keys()) if (!ids.has(id)) { this.remotes.delete(id); this.poses.delete(id); }
  }

  smoothVisual(deltaSeconds: number): void {
    const retain = Math.exp(-12 * Math.min(deltaSeconds, .1));
    this.visualX *= retain; this.visualY *= retain; this.visualZ *= retain;
  }

  remoteIds(): IterableIterator<string> { return this.remotes.keys(); }

  /** Instante do servidor em que os remotos estão sendo desenhados: vai junto do tiro (compensação de latência). */
  renderTime(localNow = performance.now()): number { return this.clock.renderTime(localNow); }

  /** Pose de um remoto no `renderTime`. O objeto devolvido é reaproveitado entre quadros. */
  remotePlayer(id: string, localNow = performance.now()): FpsSnapshotPlayer | null {
    const samples = this.remotes.get(id);
    if (!samples?.length) return null;
    let pose = this.poses.get(id);
    if (!pose) { pose = { ...samples[0].player }; this.poses.set(id, pose); }
    const target = this.clock.renderTime(localNow);
    if (target <= samples[0].at) return Object.assign(pose, samples[0].player);
    for (let i = 1; i < samples.length; i++) {
      if (target <= samples[i].at) {
        const before = samples[i - 1], after = samples[i];
        return interpolatePlayer(before.player, after.player, (target - before.at) / Math.max(1e-3, after.at - before.at), pose);
      }
    }
    const last = samples[samples.length - 1].player;
    if (!last.alive || !last.connected) return Object.assign(pose, last);
    return extrapolatePlayer(last, Math.min(MAX_EXTRAPOLATION_MS, target - samples[samples.length - 1].at) / 1000, pose);
  }
}
