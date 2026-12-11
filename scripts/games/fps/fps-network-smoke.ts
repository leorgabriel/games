import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io, type Socket } from "socket.io-client";
import type { FpsRoomView, FpsSnapshot } from "../../../games/fps/shared/types.js";
import { ACTIVE_MAP } from "../../../games/fps/shared/map.js";

// Limite derivado do mapa, não fixo: o servidor nunca deve aceitar posição fora da arena.
const bound = ACTIVE_MAP.halfSize + 2;

const port = 42000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["dist/server/index.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port) }, stdio: "pipe" });
server.stderr.on("data", (chunk) => process.stderr.write(String(chunk)));
const sockets: Socket[] = [];
const latest = new Map<Socket, FpsSnapshot>();
const latestRoom = new Map<Socket, FpsRoomView>();
const counts = new Map<Socket, number>();
const waitFor = async <T>(check: () => T | false | Promise<T | false>, label: string, attempts = 100): Promise<T> => {
  for (let i = 0; i < attempts; i++) { const result = await check(); if (result) return result; await delay(50); }
  throw new Error(`Timeout: ${label}`);
};
const state = (socket: Socket, predicate: (view: FpsRoomView) => boolean, label: string) => new Promise<FpsRoomView>((resolve, reject) => {
  const timer = setTimeout(() => { socket.off("state", handler); reject(new Error(`Timeout: ${label}`)); }, 12_000);
  const handler = (view: FpsRoomView) => { if (predicate(view)) { clearTimeout(timer); socket.off("state", handler); resolve(view); } };
  socket.on("state", handler);
});
const connect = async (token: string): Promise<Socket> => {
  const socket = io(`${origin}/fps`, { auth: { token }, transports: ["websocket"] }); sockets.push(socket);
  socket.on("snapshot", (snapshot: FpsSnapshot) => { latest.set(socket, snapshot); counts.set(socket, (counts.get(socket) ?? 0) + 1); });
  socket.on("state", (view: FpsRoomView) => latestRoom.set(socket, view));
  await new Promise<void>((resolve) => socket.connected ? resolve() : socket.once("connect", resolve));
  return socket;
};
const input = (seq: number) => ({ seq, input: { forward: 1, right: 0, yaw: -2.4, jump: false, crouch: false, walk: false }, pitch: 0, x: 9999 });

try {
  await waitFor(async () => { try { return (await (await fetch(`${origin}/api/health`)).json()).ok; } catch { return false; } }, "servidor");
  const host = await connect(`network-host-${port}`);
  let guest = await connect(`network-guest-${port}`);
  const created = state(host, (view) => view.phase === "lobby", "criar sala");
  host.emit("create", { name: "Anfitrião", config: { maxPlayers: 10, durationMinutes: 5, mapId: "duna" } });
  const room = await created;
  const joined = state(guest, (view) => view.code === room.code, "entrar na sala");
  guest.emit("join", { code: room.code, name: "Convidado" }); const guestView = await joined;
  const receivedChat = new Promise<{ name: string; text: string }>((resolve) => guest.once("chat", resolve));
  host.emit("chat", "mensagem de teste");
  const chat = await receivedChat; if (chat.name !== "Anfitrião" || chat.text !== "mensagem de teste") throw new Error("Chat FPS não foi entregue à sala");
  const ready = state(host, (view) => view.players.length === 2 && view.players[1].ready, "pronto");
  guest.emit("ready", true); await ready;
  const started = state(host, (view) => view.phase === "countdown", "contagem");
  host.emit("start"); await started;
  await state(host, (view) => view.phase === "playing", "início da partida");
  const first = await waitFor(() => latest.get(guest) ?? false, "snapshot de dois jogadores");
  const firstHost = first.players.find((player) => player.id === room.myId)!;
  for (let seq = 1; seq <= 45; seq++) { host.emit("input", input(seq)); await delay(17); }
  await waitFor(() => (latest.get(guest)?.players.find((player) => player.id === room.myId)?.z ?? 0) > firstHost.z + .5, "movimento remoto");
  const seenByGuest = latest.get(guest)!;
  if (seenByGuest.players.length !== 2 || seenByGuest.players.some((player) => Math.abs(player.x) > bound || Math.abs(player.z) > bound)) throw new Error("Snapshot remoto inválido ou posição falsificada aceita");
  guest.disconnect();
  guest = await connect(`network-guest-${port}`);
  const resumed = await waitFor(() => { const snapshot = latest.get(guest); return snapshot?.players.some((player) => player.id === guestView.myId) ? snapshot : false; }, "reconexão");
  if (resumed.players.length !== 2) throw new Error("Reconexão perdeu a sala");
  guest.emit("input", { ...input(1), input: { ...input(1).input, yaw: 1.1 } });
  await waitFor(() => latest.get(guest)?.self.lastSeq === 1, "sequência reiniciada");
  const lobby = state(host, (view) => view.phase === "lobby", "voltar ao lobby");
  host.emit("returnLobby"); await lobby;
  const extras: Socket[] = [];
  for (let index = 0; index < 8; index++) {
    const socket = await connect(`network-extra-${port}-${index}`); extras.push(socket);
    const joinedExtra = state(socket, (view) => view.code === room.code, `entrar ${index}`);
    socket.emit("join", { code: room.code, name: `Simulado ${index + 1}` }); await joinedExtra;
    socket.emit("ready", true);
  }
  guest.emit("ready", true);
  await waitFor(() => latestRoom.get(host)?.players.length === 10 && latestRoom.get(host)!.players.every((player) => player.ready), "dez prontos");
  const fullStart = state(host, (view) => view.phase === "countdown" && view.players.length === 10, "iniciar dez");
  host.emit("start"); await fullStart;
  await state(host, (view) => view.phase === "playing", "início da partida cheia");
  const all = [host, guest, ...extras];
  const beforeCount = counts.get(host) ?? 0;
  const measuredAt = performance.now();
  for (let seq = 1; seq <= 90; seq++) {
    for (const socket of all) socket.emit("input", { ...input(seq), input: { ...input(seq).input, yaw: 0 } });
    await delay(17);
  }
  await waitFor(() => all.every((socket) => (latest.get(socket)?.self.lastSeq ?? 0) >= 75), "dez confirmações", 60);
  const snapshot = latest.get(host)!;
  if (snapshot.players.length !== 10) throw new Error("Snapshot incompleto com dez jogadores");
  const delivered = (counts.get(host) ?? 0) - beforeCount;
  const elapsed = (performance.now() - measuredAt) / 1000;
  const rate = delivered / elapsed;
  if (rate < 50 || rate > 70) throw new Error(`Taxa de snapshots inesperada: ${rate.toFixed(1)} Hz`);
  console.log(`FPS rede: dois jogadores, reconexão e dez clientes simulados; ${delivered} snapshots em ${elapsed.toFixed(2)} s (${rate.toFixed(1)} Hz): OK`);
} finally {
  sockets.forEach((socket) => socket.disconnect()); server.kill();
}
