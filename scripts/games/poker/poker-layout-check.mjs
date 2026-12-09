import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";

const chromePath = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const appPort = 37000 + Math.floor(Math.random() * 1000);
const debugPort = 38000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${appPort}`;
const botSeats = (process.argv[2] ?? "7,8").split(",").map(Number).filter((seat) => Number.isInteger(seat) && seat > 0 && seat < 9);
const screenshotPath = process.argv[3];
const preActionMode = process.argv.includes("--preaction");
const profile = await mkdtemp(path.join(os.tmpdir(), "truco-poker-layout-"));
const server = spawn(process.execPath, ["dist/server/index.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(appPort) }, stdio: "pipe" });
const chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--remote-allow-origins=*", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
const host = io(origin, { auth: { token: `poker-layout-${appPort}` }, autoConnect: false });
let ws;
let nextId = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
  pending.set(id, { resolve, reject, timer });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
};
const waitFor = async (fn, label) => {
  for (let i = 0; i < 70; i++) {
    try { const value = await fn(); if (value) return value; } catch { /* starting */ }
    await delay(100);
  }
  throw new Error(`Timeout: ${label}`);
};
const state = (predicate) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { host.off("state", handler); reject(new Error("State timeout")); }, 5000);
  const handler = (value) => { if (predicate(value)) { clearTimeout(timer); host.off("state", handler); resolve(value); } };
  host.on("state", handler);
});
try {
  await waitFor(async () => (await (await fetch(`${origin}/api/health`)).json()).ok, "server");
  host.connect();
  await new Promise((resolve) => host.once("connect", resolve));
  const created = state((v) => v.phase === "lobby");
  host.emit("create", { name: "Você", config: { gameType: "poker", variant: "paulista", seats: 9,
    target: 12, turnSeconds: 0, rules: { covered: true, iron: false, allTie: "none", response: "team", blockChat: false, partnerHand: false, training: false, maoEspecialNoPontoN: 11 },
    poker: { startingStack: 10000, smallBlind: 50, bigBlind: 100, levelMinutes: 10 } } });
  await created;
  for (const seat of botSeats) host.emit("bot", seat);
  const started = state((v) => v.gameType === "poker" && v.phase !== "lobby");
  host.emit("start"); await started;
  const page = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((target) => target.type === "page"), "Chrome");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.addEventListener("message", async (event) => {
    const raw = typeof event.data === "string" ? event.data : await event.data.text();
    const msg = JSON.parse(raw);
    if (!msg.id || !pending.has(msg.id)) return;
    const task = pending.get(msg.id); pending.delete(msg.id); clearTimeout(task.timer);
    if (msg.error) task.reject(new Error(msg.error.message)); else task.resolve(msg.result);
  });
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
  await delay(150);
  await send("Browser.getVersion");
  await delay(500);
  await send("Emulation.setDeviceMetricsOverride", { width: 1337, height: 650, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin });
  await waitFor(() => evaluate("document.readyState === 'complete'"), "page load");
  await evaluate(`localStorage.setItem('truco-token', 'poker-layout-${appPort}')`);
  await send("Page.reload", { ignoreCache: true });
  await waitFor(() => evaluate("!!document.querySelector('.ps-table-page')"), "poker table");
  if (preActionMode) {
    if (!await evaluate("!!document.querySelector('.ps-action-dock .ps-preactions')")) await evaluate("document.querySelector('.ps-button.fold')?.click()");
    await waitFor(() => evaluate("!!document.querySelector('.ps-action-dock .ps-preactions')"), "pre-action controls");
  }

  const failures = [];
  for (const [width, height] of [[1337, 650], [1280, 720], [768, 900], [1920, 1080]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await delay(150);
    if (screenshotPath && width === 1337) {
      const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(screenshotPath, Buffer.from(screenshot.data, "base64"));
    }
    const data = await evaluate(`(() => {
      const rect = (node) => { const r = node.getBoundingClientRect(); return { left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height }; };
      const felt = rect(document.querySelector('.ps-felt'));
      const playArea = rect(document.querySelector('.ps-play-area'));
      const page = rect(document.querySelector('.ps-table-page'));
      const rows = getComputedStyle(document.querySelector('.ps-table-page')).gridTemplateRows;
      const board = rect(document.querySelector('.ps-board'));
      const seats = [...document.querySelectorAll('.ps-seat-anchor')].map((node) => ({ seat: Number(node.querySelector('.ps-seat').dataset.seat), box: rect(node.querySelector('.ps-seat')), hole: node.querySelector('.ps-hole') ? rect(node.querySelector('.ps-hole')) : null }));
      const dock = rect(document.querySelector('.ps-action-dock'));
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;top:-10000px;left:0;display:flex;width:' + dock.width + 'px;visibility:hidden';
      probe.innerHTML = '<div class="ps-preactions"><span>PRÉ-AÇÃO</span><label><input type="checkbox">Desistir / Passar</label><label><input type="checkbox">Passar / Pagar qualquer</label><label><input type="checkbox">Pagar qualquer</label></div>';
      document.body.append(probe);
      const actualPre = document.querySelector('.ps-action-dock .ps-preactions');
      const preNode = actualPre ?? probe.firstElementChild;
      const pre = rect(preNode);
      const preChildren = [...preNode.children].map(rect);
      const preContentWidth = Math.max(...preChildren.map((box) => box.right)) - Math.min(...preChildren.map((box) => box.left));
      probe.remove();
      const actionButtons = [...document.querySelectorAll('.ps-action-controls .ps-button')].map(rect);
      return { page, rows, felt, playArea, board, seats, dock, pre, preActual:!!actualPre, preContentWidth, actionButtons, viewport: { width:innerWidth,height:innerHeight, scrollWidth:document.documentElement.scrollWidth } };
    })()`);
    const overlap = (a, b) => Math.max(0, Math.min(a.right,b.right)-Math.max(a.left,b.left)) * Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
    const issues = [];
    for (const seat of data.seats) {
      for (const [kind, box] of [["assento", seat.box], ["cartas", seat.hole]]) {
        if (!box) continue;
        if (box.left < data.felt.left + 4 || box.right > data.felt.right - 4 || box.top < data.felt.top + 4 || box.bottom > data.felt.bottom - 4) issues.push(`${kind} ${seat.seat} fora da mesa`);
        if (overlap(box, data.board) > 100) issues.push(`${kind} ${seat.seat} sobre o board (${Math.round(box.left)}–${Math.round(box.right)} × ${Math.round(box.top)}–${Math.round(box.bottom)}; board ${Math.round(data.board.left)}–${Math.round(data.board.right)} × ${Math.round(data.board.top)}–${Math.round(data.board.bottom)})`);
        const visible = { left: Math.max(box.left, data.playArea.left), top: Math.max(box.top, data.playArea.top), right: Math.min(box.right, data.playArea.right), bottom: Math.min(box.bottom, data.playArea.bottom) };
        if (visible.right > visible.left && visible.bottom > visible.top && overlap(visible, data.dock) > 100) issues.push(`${kind} ${seat.seat} sob ações`);
      }
    }
    for (let i = 0; i < data.seats.length; i++) for (let j = i+1; j < data.seats.length; j++) {
      const a = data.seats[i], b = data.seats[j];
      if (overlap(a.box, b.box) > 100) issues.push(`assentos ${a.seat}/${b.seat} sobrepostos`);
      if (a.hole && overlap(a.hole, b.box) > 100) issues.push(`cartas ${a.seat} sobre assento ${b.seat}`);
      if (b.hole && overlap(b.hole, a.box) > 100) issues.push(`cartas ${b.seat} sobre assento ${a.seat}`);
      if (a.hole && b.hole && overlap(a.hole, b.hole) > 100) issues.push(`cartas ${a.seat}/${b.seat} sobrepostas`);
    }
    if (data.preActual) {
      if (data.pre.height > 38 || data.preContentWidth > Math.min(data.dock.width - 20, 500)) issues.push(`pré-ação grande: ${Math.round(data.preContentWidth)}×${Math.round(data.pre.height)}px`);
    } else if (width > 900 && data.pre.width > 190) issues.push(`pré-ação larga: ${Math.round(data.pre.width)}px`);
    else if (width <= 900 && data.pre.height > 70) issues.push(`pré-ação alta: ${Math.round(data.pre.height)}px`);
    if (width > 900 && data.seats.length <= 4 && data.felt.bottom > data.dock.top - 2) issues.push(`mesa encosta na barra: ${Math.round(data.felt.bottom - data.dock.top)}px (área ${Math.round(data.playArea.top)}–${Math.round(data.playArea.bottom)}, feltro ${Math.round(data.felt.top)}–${Math.round(data.felt.bottom)}, barra ${Math.round(data.dock.top)}, linhas ${data.rows})`);
    for (const button of data.actionButtons) if (button.left < data.dock.left + 3 || button.right > data.dock.right - 3 || button.height < 44) issues.push(`botão de ação fora da barra (${Math.round(button.left)}–${Math.round(button.right)}, altura ${Math.round(button.height)})`);
    if (width > 900 && data.dock.bottom > height + 2) issues.push(`barra abaixo da tela: ${Math.round(data.dock.bottom)}px`);
    if (data.viewport.scrollWidth > width + 2) issues.push(`rolagem horizontal: ${data.viewport.scrollWidth}px`);
    if (issues.length) failures.push(`${width}×${height}: ${issues.join('; ')}`);
    console.log(`${width}×${height}: ${issues.length ? issues.join('; ') : 'OK'}`);
  }
  if (failures.length) throw new Error(`${failures.length} resoluções com colisões`);
} finally {
  try { await send("Browser.close"); } catch { /* closing */ }
  ws?.close(); host.disconnect(); chrome.kill(); server.kill();
  if (chrome.exitCode === null) await Promise.race([new Promise((resolve) => chrome.once("exit", resolve)), delay(700)]);
  const temp = path.resolve(os.tmpdir()) + path.sep;
  if (path.resolve(profile).startsWith(temp)) await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }).catch((error) => { if (error.code !== "EBUSY") throw error; });
}
