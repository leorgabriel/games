import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";
import { defaultRules } from "../../../games/truco/engine/game.js";
import type { View } from "../../../shared/protocol.js";

const port = 36000 + Math.floor(Math.random() * 2000);
const child = spawn(process.execPath, ["dist/server/index.js"], {
  cwd: process.cwd(), env: { ...process.env, PORT: String(port) }, stdio: "pipe",
});
child.stderr.on("data", (data) => process.stderr.write(String(data)));
const url = `http://127.0.0.1:${port}`;
const host = io(url, { auth: { token: `cacheta-host-${port}` }, autoConnect: false });
const guest = io(url, { auth: { token: `cacheta-guest-${port}` }, autoConnect: false });
const next = (client: typeof host, label: string, predicate: (view: View) => boolean) =>
  new Promise<View>((resolve, reject) => {
    const timer = setTimeout(() => { client.off("state", handler); reject(new Error(`Estado não recebido: ${label}`)); }, 5000);
    const handler = (view: View) => {
      if (!predicate(view)) return;
      clearTimeout(timer); client.off("state", handler); resolve(view);
    };
    client.on("state", handler);
  });
try {
  let healthy = false;
  for (let i = 0; i < 30; i++) {
    try { healthy = ((await (await fetch(`${url}/api/health`)).json()) as { ok: boolean }).ok; if (healthy) break; } catch { /* startup */ }
    await delay(200);
  }
  if (!healthy) throw new Error("Servidor não iniciou");
  host.connect(); guest.connect();
  await Promise.all([host.connected ? Promise.resolve() : new Promise<void>((resolve) => host.once("connect", resolve)),
    guest.connected ? Promise.resolve() : new Promise<void>((resolve) => guest.once("connect", resolve))]);
  const created = next(host, "sala", (view) => view.gameType === "cacheta" && view.phase === "lobby");
  host.emit("create", { name: "Ana", config: { gameType: "cacheta", variant: "paulista", seats: 5,
    target: 12, turnSeconds: 0, rules: defaultRules("paulista") } });
  const room = await created;
  const joined = next(guest, "entrada", (view) => view.players.filter(Boolean).length === 2);
  guest.emit("join", { code: room.code, name: "Bia" });
  await joined;
  const startedHost = next(host, "início anfitrião", (view) => view.phase === "playing");
  const startedGuest = next(guest, "início convidado", (view) => view.phase === "playing");
  host.emit("start");
  const [a, b] = await Promise.all([startedHost, startedGuest]);
  if (a.cacheta?.hand.length !== 9 || b.cacheta?.hand.length !== 9 || a.cacheta.handCounts.filter(Boolean).length !== 2)
    throw new Error("Distribuição incorreta");
  if (a.cacheta.hand.some((card) => b.cacheta!.hand.some((other) => other.id === card.id)))
    throw new Error("Cartas privadas foram expostas");
  const rejected = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Ação fora da vez não rejeitada")), 5000);
    guest.once("errorMessage", (message) => { clearTimeout(timer); resolve(message); });
  });
  guest.emit("cachetaAction", { type: "draw", source: "stock" });
  if (!(await rejected).includes("sua vez")) throw new Error("Validação de turno falhou");
  const drew = next(host, "compra", (view) => view.cacheta?.hand.length === 10);
  host.emit("cachetaAction", { type: "draw", source: "stock" });
  const afterDraw = await drew;
  const forbiddenCard = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Carta adversária não foi rejeitada")), 5000);
    host.once("errorMessage", (message) => { clearTimeout(timer); resolve(message); });
  });
  host.emit("cachetaAction", { type: "discard", cardId: b.cacheta.hand[0].id });
  if (!(await forbiddenCard).includes("não encontrada")) throw new Error("Validação de propriedade da carta falhou");
  const discarded = next(guest, "descarte", (view) => view.cacheta?.turn === view.mySeat && !!view.cacheta.discard);
  host.emit("cachetaAction", { type: "discard", cardId: afterDraw.cacheta!.hand.at(-1)!.id });
  await discarded;
  console.log("Cacheta: sala incompleta, cartas privadas, turnos, compra e descarte OK");
} finally {
  host.disconnect(); guest.disconnect(); child.kill();
}
