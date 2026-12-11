// Converte os sets PBR CC0 do ambientCG (1K-JPG, já baixados e descompactados) nas texturas
// dos mapas do FPS, em client/public/textures/fps/<superfície>/:
//   color.webp  — cor (sRGB)
//   normal.webp — normal no padrão OpenGL (o do three.js)
//   orm.webp    — R = oclusão, G = rugosidade (o three lê aoMap do R e roughnessMap do G)
//
//   node scripts/games/fps/assets/build-map-textures.mjs <pasta-dos-downloads>
//
// A pasta tem uma subpasta por set com os JPGs dentro (qualquer profundidade), como sai do
// zip `<Id>_1K-JPG.zip` de https://ambientcg.com/get?file=<Id>_1K-JPG.zip. O céu HDR do
// Poly Haven é copiado sem conversão (ver CREDITS.md).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const OUT = path.join(root, "client/public/textures/fps");
const source = process.argv[2];
if (!source) throw new Error("Uso: node build-map-textures.mjs <pasta-dos-downloads>");

/** Superfície -> set do ambientCG e lado da textura em pixels. */
export const SETS = {
  ground: { id: "Ground102", size: 1024 },
  sand: { id: "Ground080", size: 1024 },
  stone: { id: "Bricks108A", size: 1024 },
  clay: { id: "Bricks094", size: 1024 },
  sandstone: { id: "Bricks109A", size: 1024 },
  plaster: { id: "Plaster007", size: 1024 },
  wood: { id: "Planks023A", size: 1024 },
  door: { id: "PaintedWood008B", size: 1024 },
};

const files = [];
const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else files.push(full); } };
walk(source);
const find = (id, suffix) => {
  const hit = files.find((file) => path.basename(file) === `${id}_1K-JPG_${suffix}.jpg`);
  if (!hit) throw new Error(`Falta ${id} ${suffix}`);
  return hit;
};

let total = 0;
for (const [name, { id, size }] of Object.entries(SETS)) {
  const dir = path.join(OUT, name);
  fs.mkdirSync(dir, { recursive: true });
  const resize = (file) => sharp(file).resize(size, size, { kernel: "lanczos3" });
  await resize(find(id, "Color")).webp({ quality: 78, effort: 6 }).toFile(path.join(dir, "color.webp"));
  await resize(find(id, "NormalGL")).webp({ quality: 82, effort: 6 }).toFile(path.join(dir, "normal.webp"));
  const ao = await resize(find(id, "AmbientOcclusion")).greyscale().raw().toBuffer();
  const rough = await resize(find(id, "Roughness")).greyscale().raw().toBuffer();
  const orm = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) { orm[i * 3] = ao[i * (ao.length / (size * size))]; orm[i * 3 + 1] = rough[i * (rough.length / (size * size))]; }
  await sharp(orm, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 75, effort: 6 }).toFile(path.join(dir, "orm.webp"));
  const bytes = ["color", "normal", "orm"].reduce((sum, file) => sum + fs.statSync(path.join(dir, `${file}.webp`)).size, 0);
  total += bytes;
  console.log(`${name.padEnd(10)} ${id.padEnd(16)} ${(bytes / 1024).toFixed(0)} KB`);
}
console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB`);
