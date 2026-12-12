// App desktop: abre o hub dos jogos numa janela própria.
// "Hospedar" sobe o servidor do jogo dentro do app; "Entrar" abre o servidor de um amigo.
import { app, BrowserWindow, Menu, ipcMain } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3001;
let win;

let serverStarted = false;

/** Já tem servidor de jogo respondendo nesta porta (outra janela ou o npm run dev)? */
async function serverRunning() {
  try {
    const res = await fetch(`http://localhost:${PORT}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function startServer() {
  if (serverStarted || (await serverRunning())) return;
  process.env.PORT = String(PORT);
  await import(pathToFileURL(path.join(here, "../dist/server/index.js")).href);
  serverStarted = true;
}

// Porta presa por outro programa: avisa em vez de derrubar o app.
process.on("uncaughtException", (err) => {
  const msg = err && err.code === "EADDRINUSE" ? `A porta ${PORT} está em uso por outro programa.` : String(err?.message || err);
  if (win) win.webContents.executeJavaScript(`document.getElementById("err") && (document.getElementById("err").textContent = ${JSON.stringify("Erro: " + msg)})`).catch(() => {});
  console.error(err);
});

function createWindow() {
  // Sem menu: Ctrl+W e afins não fecham a janela no meio da partida.
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    backgroundColor: "#0b1020",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(here, "preload.cjs") },
  });
  win.maximize();
  win.loadFile(path.join(here, "launcher.html"));
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") { win.setFullScreen(!win.isFullScreen()); event.preventDefault(); }
    if (input.key === "F12") { win.webContents.toggleDevTools(); event.preventDefault(); }
  });
}

ipcMain.handle("host", async () => {
  await startServer();
  await win.loadURL(`http://localhost:${PORT}`);
});
ipcMain.handle("join", async (_e, address) => {
  const raw = String(address || "").trim();
  const url = /^https?:\/\//.test(raw) ? raw : `http://${raw}${raw.includes(":") ? "" : `:${PORT}`}`;
  await win.loadURL(url);
});

// Mais fps: sem limite do vsync do Chromium.
app.commandLine.appendSwitch("disable-frame-rate-limit");
app.commandLine.appendSwitch("disable-gpu-vsync");
// Uma janela só: duas instâncias brigam pelo cache e pela porta do servidor.
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
