// Exporta mapas, armas, recuo e hitboxes do FPS para JSON, lidos pelo projeto Godot em godot/fps.
import { writeFileSync } from "node:fs";
import { fpsMaps } from "../../../games/fps/shared/map.js";
import { FPS_WEAPONS } from "../../../games/fps/shared/weapons.js";
import { RECOIL_PATTERNS } from "../../../games/fps/shared/recoil.js";
import { FPS_HITBOXES, HIT_MULTIPLIERS } from "../../../games/fps/shared/hitboxes.js";
import { FPS_PHYSICS } from "../../../games/fps/shared/movement.js";

const out = "godot/fps/data";
const maps = Object.fromEntries(Object.entries(fpsMaps).map(([id, m]) => [id, {
  id, name: m.name, halfSize: m.halfSize, boxes: m.boxes, spawns: m.spawns, waypoints: m.waypoints,
}]));
writeFileSync(`${out}/maps.json`, JSON.stringify(maps, null, 1));
writeFileSync(`${out}/weapons.json`, JSON.stringify({ weapons: FPS_WEAPONS, recoil: RECOIL_PATTERNS }, null, 1));
writeFileSync(`${out}/body.json`, JSON.stringify({ physics: FPS_PHYSICS, hitboxes: FPS_HITBOXES, multipliers: HIT_MULTIPLIERS }, null, 1));
console.log("dados exportados para", out);

// Modelos e sons do jogo web, copiados para o projeto Godot.
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("godot/fps/assets/models", { recursive: true });
mkdirSync("godot/fps/assets/sounds", { recursive: true });
for (const f of ["ak74", "m4", "cheytac", "remington", "ct", "tr", "arms", "hands"]) cpSync(`client/public/models/fps/${f}.glb`, `godot/fps/assets/models/${f}.glb`);
cpSync("client/public/sounds/fps", "godot/fps/assets/sounds", { recursive: true });
console.log("assets copiados");

// O Godot não importa os "extras" da cena do glTF (nomes dos ossos, pontos das mãos): lê aqui.
import { readFileSync } from "node:fs";
const glbExtras = (file: string) => {
  const buf = readFileSync(file);
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString("utf8")).scenes[0].extras ?? {};
};
writeFileSync(`${out}/rigs.json`, JSON.stringify({
  ct: glbExtras("client/public/models/fps/ct.glb"),
  tr: glbExtras("client/public/models/fps/tr.glb"),
  arms: glbExtras("client/public/models/fps/arms.glb"),
}, null, 1));
console.log("rigs exportados");
