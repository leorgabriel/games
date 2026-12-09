import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";
import { defaultRules } from "../../../games/truco/engine/game.js";
import type { View } from "../../../shared/protocol.js";

const port = 35000 + Math.floor(Math.random() * 1000);
const child = spawn(process.execPath, ["dist/server/index.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port) }, stdio: "pipe" });
child.stderr.on("data", (data) => process.stderr.write(String(data)));
const url = `http://127.0.0.1:${port}`;
const client = io(url, { autoConnect: false, auth: { token: `blackjack-smoke-${port}` } });
try {
  let ready = false;
  for (let i = 0; i < 40; i++) { try { ready = (await (await fetch(`${url}/api/health`)).json() as { ok: boolean }).ok; if (ready) break; } catch { /* booting */ } await delay(150); }
  if (!ready) throw new Error("Servidor não iniciou");
  client.connect(); await new Promise<void>((resolve) => client.once("connect", resolve));
  const result = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Rodada de blackjack não terminou")), 20000);
    const sent = new Set<string>();
    client.on("errorMessage", (message: string) => { clearTimeout(timer); reject(new Error(message)); });
    client.on("state", (view: View) => {
      if (view.phase === "lobby" && view.gameType === "blackjack") { if (!sent.has("start")) { sent.add("start"); client.emit("start"); } return; }
      const game = view.blackjack; if (!game) return;
      if (game.phase !== "settled" && game.dealer[1]) { clearTimeout(timer); reject(new Error("Carta fechada do dealer vazou")); return; }
      if (game.phase === "settled") { if (!game.dealer[1] || !game.seats[0].hands[0]?.result) reject(new Error("Resultado incompleto")); else resolve(); clearTimeout(timer); return; }
      const key = `${game.handNumber}-${game.phase}-${game.turn}-${game.handIndex}`;
      if (sent.has(key)) return;
      if (game.phase === "betting" && !game.seats[0].responded) client.emit("blackjackAction", { type: "bet", amount: 10 });
      else if (game.phase === "insurance" && game.turn === 0) client.emit("blackjackAction", { type: "insurance", take: false });
      else if (game.phase === "acting" && game.turn === 0) client.emit("blackjackAction", { type: "stand" });
      else return;
      sent.add(key);
    });
  });
  client.emit("create", { name: "Ana", config: { gameType: "blackjack", variant: "paulista", seats: 1, target: 12, turnSeconds: 0, rules: defaultRules("paulista"), blackjack: { startingStack: 10000, minBet: 10, maxBet: 1000 } } });
  await result;
  console.log("Blackjack Socket.IO: sala, aposta, carta oculta, ações e resultado OK");
} finally { client.disconnect(); child.kill(); }
