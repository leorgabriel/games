// Abre o FPS em Godot (godot/fps). Acha o Godot instalado pelo winget ou usa GODOT do ambiente.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";

function findGodot() {
  if (process.env.GODOT) return process.env.GODOT;
  const base = path.join(os.homedir(), "AppData/Local/Microsoft/WinGet/Packages");
  if (existsSync(base)) {
    for (const dir of readdirSync(base).filter((d) => d.startsWith("GodotEngine.GodotEngine"))) {
      const exe = readdirSync(path.join(base, dir)).find((f) => /^Godot_v4.*_win64\.exe$/.test(f));
      if (exe) return path.join(base, dir, exe);
    }
  }
  return "godot";
}

const args = process.argv.includes("--editor") ? ["--path", "godot/fps", "-e"] : ["--path", "godot/fps"];
spawn(findGodot(), args, { stdio: "inherit", detached: true }).unref();
