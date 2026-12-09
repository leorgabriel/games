import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";

const chromePath = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const appPort = 39000 + Math.floor(Math.random() * 1000);
const debugPort = 40000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${appPort}`;
const imagePaths = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const profile = await mkdtemp(path.join(os.tmpdir(), "truco-fps-browser-"));
const server = spawn(process.execPath, ["dist/server/index.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(appPort) }, stdio: "pipe" });
server.stderr.on("data", (chunk) => process.stderr.write(String(chunk)));
const chrome = spawn(chromePath, ["--headless=new", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-gpu-sandbox", "--no-first-run", "--no-default-browser-check", "--remote-allow-origins=*", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
let ws;
const guests = [];
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const key = ++id; const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
  pending.set(key, { resolve, reject, timer }); ws.send(JSON.stringify({ id: key, method, params }));
});
const evaluate = async (expression) => {
  const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text);
  return reply.result.value;
};
const waitFor = async (fn, label) => {
  for (let attempt = 0; attempt < 80; attempt++) { try { const value = await fn(); if (value) return value; } catch { /* initializing */ } await delay(100); }
  throw new Error(`Timeout: ${label}`);
};
try {
  await waitFor(async () => (await (await fetch(`${origin}/api/health`)).json()).ok, "servidor");
  const page = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((item) => item.type === "page"), "Chrome");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.addEventListener("message", async (event) => {
    const message = JSON.parse(typeof event.data === "string" ? event.data : await event.data.text());
    if (!message.id || !pending.has(message.id)) return;
    const task = pending.get(message.id); pending.delete(message.id); clearTimeout(task.timer);
    if (message.error) task.reject(new Error(message.error.message)); else task.resolve(message.result);
  });
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin });
  await waitFor(() => evaluate("document.readyState === 'complete'"), "página inicial");
  await evaluate("localStorage.setItem('truco-name','Teste FPS'); localStorage.setItem('truco-token','fps-browser-check')");
  await send("Page.reload", { ignoreCache: true });
  await waitFor(() => evaluate("!!document.querySelector('.fps-home-entry')"), "botão FPS");
  await evaluate("document.querySelector('.fps-home-entry').click()");
  await waitFor(() => evaluate("!!document.querySelector('.fps-panel')"), "lobby FPS");
  await waitFor(() => evaluate("document.querySelector('.fps-status')?.textContent.includes('Conectado')"), "conexão FPS");
  if (imagePaths[1]) { const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); await writeFile(imagePaths[1], Buffer.from(screenshot.data, "base64")); }
  await evaluate("document.querySelector('.fps-panel .fps-primary').click()");
  await waitFor(() => evaluate("!!document.querySelector('.fps-waiting')"), "sala FPS");
  const guestCount = Number(process.argv.find((argument) => argument.startsWith("--guests="))?.split("=")[1]) || (process.argv.includes("--with-guest") ? 1 : 0);
  for (let index = 0; index < guestCount; index++) {
    const guest = io(`${origin}/fps`, { auth: { token: `fps-browser-guest-${appPort}-${index}` }, transports: ["websocket"] });
    guests.push(guest);
    await new Promise((resolve) => guest.once("connect", resolve));
    const code = await evaluate("document.querySelector('.fps-room-code strong').textContent");
    guest.emit("join", { code, name: index === 0 ? "Amigo" : `Jogador ${index + 2}` });
    await waitFor(() => evaluate(`document.querySelectorAll('.fps-player-list > div').length === ${index + 2}`), "jogador no lobby");
    guest.emit("ready", true);
    await waitFor(() => evaluate("document.querySelector('.fps-player-list > div:last-child')?.textContent.includes('Pronto')"), "segundo jogador pronto");
  }
  await evaluate("document.querySelector('.fps-waiting .fps-primary').click()");
  await waitFor(() => evaluate("!!document.querySelector('.fps-canvas-host canvas')"), "canvas 3D");
  if (guests.length) await waitFor(() => evaluate(`document.querySelector('.fps-canvas-host')?.dataset.remoteAvatars === '${guests.length}'`), "avatares remotos");
  await delay(600);
  const state = await evaluate("(() => { const canvas=document.querySelector('.fps-canvas-host canvas'); return { width:canvas.width, height:canvas.height, error:document.querySelector('.fps-error')?.textContent || '', map:document.querySelector('.fps-game-brand strong')?.textContent }; })()");
  if (state.width < 1000 || state.height < 600 || state.error || state.map !== "PÁTIO DE AREIA") throw new Error(`Cena inválida: ${JSON.stringify(state)}`);
  await send("Page.bringToFront");
  await evaluate("document.addEventListener('pointerlockerror', () => { window.__fpsLockError = true; })");
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 720, y: 450, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 720, y: 450, button: "left", clickCount: 1 });
  try { await waitFor(() => evaluate("!!document.pointerLockElement && !document.querySelector('.fps-lock-panel')"), "captura do mouse"); }
  catch (error) { console.log("Pointer Lock diagnóstico:", await evaluate("({ target: document.elementFromPoint(720,450)?.className || '', locked: !!document.pointerLockElement, lockError: !!window.__fpsLockError, panel: !!document.querySelector('.fps-lock-panel') })")); throw error; }
  if (imagePaths[0]) { const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); await writeFile(imagePaths[0], Buffer.from(screenshot.data, "base64")); }
  console.log(`FPS no navegador: entrada, sala, cena Three.js ${state.width}×${state.height}${guests.length ? `, ${guests.length} avatares remotos` : ""} e mouse travado: OK`);
} finally {
  guests.forEach((guest) => guest.disconnect()); ws?.close(); server.kill(); chrome.kill();
  if (path.resolve(profile).startsWith(path.resolve(os.tmpdir()) + path.sep)) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
