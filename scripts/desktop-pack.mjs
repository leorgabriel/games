// Monta release/Jogos LAN/ com o electron.exe original (o Smart App Control aceita pela
// reputação; o exe que o electron-builder modifica perde isso e é bloqueado) e gera o zip.
import { cpSync, rmSync, renameSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const out = "release/Jogos LAN";
rmSync(out, { recursive: true, force: true });
cpSync("node_modules/electron/dist", out, { recursive: true });
renameSync(`${out}/electron.exe`, `${out}/Jogos LAN.exe`);
rmSync(`${out}/resources/default_app.asar`, { force: true });
cpSync("release/win-unpacked/resources/app.asar", `${out}/resources/app.asar`);
if (existsSync("release/Jogos LAN.zip")) rmSync("release/Jogos LAN.zip");
execFileSync("C:/Windows/System32/tar.exe", ["-a", "-c", "-f", "Jogos LAN.zip", "Jogos LAN"], { cwd: "release", stdio: "inherit" });
console.log("Pronto: release/Jogos LAN.zip");
