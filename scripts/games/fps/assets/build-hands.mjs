// Converte a mão esculpida (docs/referencias/mão/right_hand.OBJ, ~1,1 milhão de faces do ZBrush)
// na malha leve das mãos em primeira pessoa: client/public/models/fps/hands.glb.
//
//   npm run build:fps-assets
//
// A redução é por agrupamento de vértices numa grade (sem dependências), mas aqui com normais
// suaves: a mão fica a centímetros da câmera, então facetas apareceriam. Só a mão direita é
// gravada; a esquerda é o espelho dela, montado no jogo.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { createGlb, loadFbxTools } from "./glb.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const objPath = path.join(root, "docs/referencias/mão/right_hand.OBJ");
const outPath = path.join(root, "client/public/models/fps/hands.glb");
const { THREE } = await loadFbxTools(root);

/** Comprimento da mão (punho à ponta do dedo médio), em metros. */
const LENGTH = 0.19;
/** Célula da grade, como fração do comprimento: ~5 mm na mão final. */
const CELL = 0.026;

// ---------- leitura em fluxo: o arquivo tem 77 MB ----------
const positions = [];
const faces = [];
const lines = readline.createInterface({ input: fs.createReadStream(objPath), crlfDelay: Infinity });
for await (const line of lines) {
  if (line.charCodeAt(0) === 118 && line.charCodeAt(1) === 32) { // "v "
    const parts = line.split(" ");
    positions.push(+parts[1], +parts[2], +parts[3]);
  } else if (line.charCodeAt(0) === 102 && line.charCodeAt(1) === 32) { // "f "
    const ids = line.slice(2).trim().split(/\s+/).map((token) => parseInt(token, 10) - 1);
    for (let i = 1; i + 1 < ids.length; i++) faces.push(ids[0], ids[i], ids[i + 1]);
  }
}
const vertexCount = positions.length / 3;

// ---------- enquadramento: maior eixo vira o comprimento ----------
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < vertexCount; i++) for (let a = 0; a < 3; a++) {
  const v = positions[i * 3 + a]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v;
}
const size = max.map((v, a) => v - min[a]);
const scale = LENGTH / Math.max(...size);
const center = max.map((v, a) => (v + min[a]) / 2);
const cell = LENGTH * CELL;

// ---------- redução por grade, mantendo vértices compartilhados (normais suaves) ----------
const cells = new Map();
const sums = [];
const remap = new Uint32Array(vertexCount);
for (let i = 0; i < vertexCount; i++) {
  const x = (positions[i * 3] - center[0]) * scale, y = (positions[i * 3 + 1] - center[1]) * scale, z = (positions[i * 3 + 2] - center[2]) * scale;
  const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  let id = cells.get(key);
  if (id === undefined) { id = sums.length / 4; cells.set(key, id); sums.push(0, 0, 0, 0); }
  sums[id * 4] += x; sums[id * 4 + 1] += y; sums[id * 4 + 2] += z; sums[id * 4 + 3]++;
  remap[i] = id;
}
const seen = new Set();
const triangles = [];
for (let t = 0; t < faces.length; t += 3) {
  const a = remap[faces[t]], b = remap[faces[t + 1]], c = remap[faces[t + 2]];
  if (a === b || b === c || a === c) continue;
  const key = a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
  if (seen.has(key)) continue;
  seen.add(key); triangles.push(a, b, c);
}
const used = new Map();
const out = [];
const index = triangles.map((id) => {
  let next = used.get(id);
  if (next === undefined) { next = used.size; used.set(id, next); out.push(sums[id * 4] / sums[id * 4 + 3], sums[id * 4 + 1] / sums[id * 4 + 3], sums[id * 4 + 2] / sums[id * 4 + 3]); }
  return next;
});
const geometry = new THREE.BufferGeometry();
geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(out), 3));
geometry.setIndex(index);
geometry.computeVertexNormals();

const glb = createGlb();
const skin = glb.addMaterial({ name: "skin", pbrMetallicRoughness: { baseColorFactor: [0.72, 0.5, 0.38, 1], metallicFactor: 0, roughnessFactor: 0.62 } });
glb.addMesh("right_hand", geometry, skin);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, glb.toBuffer("hands", { length: LENGTH, sourceSize: size.map((v) => +(v * scale).toFixed(4)) }));
console.log(`hands.glb: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${faces.length / 3} -> ${index.length / 3} triângulos, ${size.map((v) => (v * scale).toFixed(3)).join(" × ")} m`);
