import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io, type Socket } from "socket.io-client";
import type { FpsRoomView, FpsRoomSummary } from "../../../games/fps/shared/types.js";

const port = 35000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["dist/server/index.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port) }, stdio: "pipe" });
server.stderr.on("data", (chunk) => process.stderr.write(String(chunk)));
const sockets: Socket[] = [];
const next = <T>(socket: Socket, event: string, predicate: (value: T) => boolean, label: string) => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => { socket.off(event, handler); reject(new Error(`Timeout: ${label}`)); }, 5000);
  const handler = (value: T) => { if (predicate(value)) { clearTimeout(timer); socket.off(event, handler); resolve(value); } };
  socket.on(event, handler);
});
try {
  let healthy = false;
  for (let i = 0; i < 30; i++) { try { healthy = (await (await fetch(`${origin}/api/health`)).json()).ok; if (healthy) break; } catch { /* aguardando */ } await delay(200); }
  if (!healthy) throw new Error("Servidor não iniciou");
  const host = io(`${origin}/fps`, { auth: { token: `fps-host-${port}` }, transports: ["websocket"] });
  const guest = io(`${origin}/fps`, { auth: { token: `fps-guest-${port}` }, transports: ["websocket"] });
  const cards = io(origin, { auth: { token: `cards-check-${port}` }, transports: ["websocket"] });
  sockets.push(host, guest, cards);
  const cardRooms = next<unknown[]>(cards, "rooms", (value) => Array.isArray(value), "salas de cartas");
  await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.connected ? resolve() : socket.once("connect", resolve))));
  const created = next<FpsRoomView>(host, "state", (value) => value.phase === "lobby", "criar FPS");
  host.emit("create", { name: "Ana", config: { maxPlayers: 4, durationMinutes: 5, mapId: "patio" } });
  const room = await created;
  if (!room.host || room.players.length !== 1) throw new Error("Lobby do anfitrião inválido");
  const listed = next<FpsRoomSummary[]>(guest, "rooms", (value) => value.some((item) => item.code === room.code), "listar FPS");
  await listed;
  const joined = next<FpsRoomView>(guest, "state", (value) => value.code === room.code && value.players.length === 2, "entrar FPS");
  guest.emit("join", { code: room.code, name: "Bia" });
  await joined;
  const ready = next<FpsRoomView>(host, "state", (value) => value.players.length === 2 && value.players[1].ready, "pronto FPS");
  guest.emit("ready", true); await ready;
  const started = next<FpsRoomView>(guest, "state", (value) => value.phase === "countdown", "iniciar contagem regressiva");
  host.emit("start"); await started;
  const back = next<FpsRoomView>(guest, "state", (value) => value.phase === "lobby", "voltar ao lobby");
  host.emit("returnLobby"); await back;
  const hostLeft = new Promise<void>((resolve) => host.once("left", resolve)); host.emit("leave"); await hostLeft;
  const botRoomCreated = next<FpsRoomView>(host, "state", (value) => value.phase === "lobby" && value.config.botCount === 1, "criar sala com bot");
  host.emit("create", { name: "Ana", config: { maxPlayers: 2, durationMinutes: 3, botCount: 1, botDifficulty: "medio", mapId: "patio" } });
  await botRoomCreated;
  const botStart = next<FpsRoomView>(host, "state", (value) => value.phase === "countdown" && value.players.length === 2 && value.players.some((player) => player.isBot), "iniciar com bot");
  host.emit("start"); await botStart;
  const legacy = await cardRooms;
  if (legacy.some((value) => typeof value === "object" && value !== null && "gameType" in value && value.gameType === "fps")) throw new Error("Sala FPS vazou para o namespace de cartas");
  console.log("FPS: lobby/rede, início solo com bot, contagem regressiva e isolamento das cartas: OK");
} finally {
  sockets.forEach((socket) => socket.disconnect());
  server.kill();
}
