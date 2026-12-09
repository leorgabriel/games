import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";
import { defaultRules } from "../../../games/truco/engine/game.js";
import type { View } from "../../../shared/protocol.js";

const port = 33000 + Math.floor(Math.random() * 2000);
const child = spawn(process.execPath, ["dist/server/index.js"], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port) },
  stdio: "pipe",
});
child.stderr.on("data", (data) => process.stderr.write(String(data)));
const url = `http://127.0.0.1:${port}`;
let host: ReturnType<typeof io> | undefined;
let guest: ReturnType<typeof io> | undefined;
try {
  let healthy = false;
  for (let i = 0; i < 30; i++) {
    try {
      healthy = (
        (await (await fetch(`${url}/api/health`)).json()) as { ok: boolean }
      ).ok;
      if (healthy) break;
    } catch {
      /* inicializando */
    }
    await delay(200);
  }
  if (!healthy) throw new Error("Servidor não iniciou");
  host = io(url, { auth: { token: "smoke-host" } });
  guest = io(url, { auth: { token: "smoke-guest" } });
  const next = (
    client: ReturnType<typeof io>,
    label: string,
    predicate: (view: View) => boolean,
  ) =>
    new Promise<View>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off("state", handler);
        reject(new Error(`Estado não recebido: ${label}`));
      }, 5000);
      const handler = (v: View) => {
        if (predicate(v)) {
          clearTimeout(timer);
          client.off("state", handler);
          resolve(v);
        }
      };
      client.on("state", handler);
    });
  await Promise.all([
    new Promise<void>((resolve) => host!.on("connect", resolve)),
    new Promise<void>((resolve) => guest!.on("connect", resolve)),
  ]);
  const created = next(host, "create", (v) => v.phase === "lobby");
  host.emit("create", {
    name: "Ana",
    config: {
      variant: "paulista",
      seats: 4,
      target: 12,
      turnSeconds: 0,
      rules: defaultRules("paulista"),
    },
  });
  const room = await created;
  const joined = next(
    guest,
    "join",
    (v) => v.players.filter(Boolean).length === 2,
  );
  guest.emit("join", { code: room.code, name: "Bia" });
  await joined;
  const switched = next(guest, "team choice", (v) => v.mySeat === 2);
  guest.emit("team", 0);
  await switched;
  host.emit("bot", 1);
  host.emit("bot", 3);
  const startedHost = next(host, "start host", (v) => v.phase === "playing");
  const startedGuest = next(guest, "start guest", (v) => v.phase === "playing");
  host.emit("start");
  const [a, b] = await Promise.all([startedHost, startedGuest]);
  if (
    a.hand.length !== 3 ||
    b.hand.length !== 3 ||
    a.hand.some((c) => !c) ||
    b.hand.some((c) => !c)
  )
    throw new Error("Mão privada inválida");
  if (a.hand.some((c) => b.hand.some((d) => d?.id === c?.id)))
    throw new Error("Cartas expostas ao adversário");
  const bad = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Jogada inválida não foi rejeitada")),
      5000,
    );
    host!.once("errorMessage", (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
  host.emit("action", { type: "play", cardId: b.hand[0]!.id });
  if (!(await bad).includes("Carta não pertence"))
    throw new Error("Validação de carta falhou");
  console.log(
    "Servidor, salas, Socket.IO, privacidade das mãos e validação: OK",
  );
} finally {
  host?.disconnect();
  guest?.disconnect();
  child.kill();
}
