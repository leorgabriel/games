// Converte os modelos CC0 do Poly Haven (glTF 1k, já baixados) nos props visuais dos mapas,
// em client/public/models/fps/props/<nome>.glb: uma malha só por arquivo, texturas WebP de
// 512 px (256 nos pequenos), geometria simplificada e comprimida com meshopt.
//
//   node scripts/games/fps/assets/build-map-props.mjs <pasta-dos-downloads>
//
// A pasta tem uma subpasta por modelo com o .gltf, o .bin e as texturas, como vêm de
// https://api.polyhaven.com/files/<id> (gltf, 1k). O cliente lê os GLBs com o MeshoptDecoder.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const OUT = path.join(root, "client/public/models/fps/props");
const source = process.argv[2];
if (!source) throw new Error("Uso: node build-map-props.mjs <pasta-dos-downloads>");

/** Nome do prop -> modelo do Poly Haven, lado máximo da textura e fração de vértices mantida. */
export const PROPS = {
  barrel: { id: "barrel_03", texture: 512, ratio: 1 },
  barrelRed: { id: "Barrel_01", texture: 512, ratio: 0.45 },
  crate: { id: "wooden_crate_01", texture: 512, ratio: 0.25 },
  sack: { id: "cement_bag", texture: 512, ratio: 1 },
  pot: { id: "planter_pot_clay", texture: 256, ratio: 0.35 },
  jerrycan: { id: "metal_jerrycan_green", texture: 256, ratio: 0.12 },
  utilityBox: { id: "utility_box_02", texture: 512, ratio: 0.3 },
  plant: { id: "potted_plant_04", texture: 512, ratio: 0.3 },
  plasticCrate: { id: "plastic_crate_02", texture: 512, ratio: 0.4 },
  trashbag: { id: "trashbag", texture: 256, ratio: 0.2 },
};

const cli = path.join(root, "node_modules/@gltf-transform/cli/bin/cli.js");
fs.mkdirSync(OUT, { recursive: true });
let total = 0;
for (const [name, { id, texture, ratio }] of Object.entries(PROPS)) {
  const dir = fs.readdirSync(source).map((entry) => path.join(source, entry)).find((entry) => path.basename(entry) === `ph-${id}`);
  if (!dir) throw new Error(`Falta o modelo ${id}`);
  const input = fs.readdirSync(dir).find((file) => file.endsWith(".gltf"));
  const output = path.join(OUT, `${name}.glb`);
  execFileSync(process.execPath, [cli, "optimize", path.join(dir, input), output,
    "--compress", "meshopt", "--texture-compress", "webp", "--texture-size", String(texture),
    "--simplify", ratio < 1 ? "true" : "false", "--simplify-ratio", String(ratio), "--simplify-error", "0.01",
    "--instance", "false", "--palette", "false"], { stdio: ["ignore", "ignore", "inherit"] });
  const bytes = fs.statSync(output).size;
  total += bytes;
  console.log(`${name.padEnd(13)} ${id.padEnd(22)} ${(bytes / 1024).toFixed(0)} KB`);
}
console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB`);
