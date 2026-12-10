// Converte o pacote AK-74 (FBX + texturas PNG) no GLB leve usado pelo FPS.
//
//   npm run build:fps-assets
//
// Lê docs/referencias/arma/AK-74_pack.fbx e docs/referencias/arma/textures_AK74, reduz as texturas
// com ak74_textures.py (Python + Pillow) e grava client/public/models/fps/ak74.glb.
// O FBX é uma vitrine com várias AKs lado a lado; aproveitamos uma de madeira e uma de
// polímero, porque as demais variações repetem a mesma geometria com outra textura.
// Os acabamentos ficam como materiais extras, indicados em scene.extras.skins.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGlb, loadFbxTools } from "./glb.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fbxPath = path.join(root, "docs/referencias/arma/AK-74_pack.fbx");
const texturesPath = path.join(root, "docs/referencias/arma/textures_AK74/textures_AK74");
const outPath = path.join(root, "client/public/models/fps/ak74.glb");
const { THREE, mergeVertices, parseFbx } = await loadFbxTools(root);

// ---------- peças escolhidas na vitrine ----------
/** AK de madeira montada na origem do FBX: corpo, trilho e móveis de madeira. */
const WOOD = { body: "AK-74_body", rail: "side_rail", handguard: "AK-74_wooden_furniture", grip: "AK-74_grip001", stock: "AK-74_wooden_stock", mag: "AK-74_bak_mag30" };
/** AK de polímero ao lado: só os móveis, deslocados para o corpo da de madeira. */
const POLYMER = { body: "AK-74_body002", handguard: "AK-74_phandguard001", grip: "AK-74__grip001", stock: "AK-74_stock001", mag: "AK-74_polymer_mag30002" };
/** Acabamento -> conjunto de peças e materiais (nomes de ak74_textures.py). */
const SKINS = {
  classica: { set: "wood", furniture: "wood_classic", mag: "mag_bakelite" },
  gasta: { set: "wood", furniture: "wood_worn", mag: "mag_bakelite" },
  polimero: { set: "polymer", furniture: "polymer_black", mag: "mag_black" },
  ameixa: { set: "polymer", furniture: "polymer_plum", mag: "mag_plum" },
  marrom: { set: "polymer", furniture: "polymer_brown", mag: "mag_brown" },
};
const CM = 0.01;

const scene = parseFbx(fs.readFileSync(fbxPath));
scene.updateMatrixWorld(true);
const byName = new Map();
scene.traverse((object) => { if (object.isMesh) byName.set(object.name, object); });
const mesh = (name) => {
  const found = byName.get(name);
  if (!found) throw new Error(`peça ausente no FBX: ${name}`);
  return found;
};
const worldGeometry = (name) => {
  const source = mesh(name);
  const geometry = new THREE.BufferGeometry();
  for (const attribute of ["position", "normal", "uv"]) geometry.setAttribute(attribute, source.geometry.getAttribute(attribute).clone());
  geometry.applyMatrix4(source.matrixWorld);
  return geometry;
};
const center = (name) => new THREE.Box3().setFromObject(mesh(name)).getCenter(new THREE.Vector3());

// Origem do modelo: eixo do ferrolho, na altura do punho. A arma aponta para -Z (frente da câmera).
const grip = new THREE.Box3().setFromObject(mesh(WOOD.grip));
const bodyBox = new THREE.Box3().setFromObject(mesh(WOOD.body));
const pivot = new THREE.Vector3(grip.getCenter(new THREE.Vector3()).x, bodyBox.getCenter(new THREE.Vector3()).y, grip.getCenter(new THREE.Vector3()).z);
const polymerShift = center(WOOD.body).sub(center(POLYMER.body));

const parts = [];
const addPart = (node, name, material, shift) => {
  const geometry = worldGeometry(name);
  if (shift) geometry.translate(shift.x, shift.y, shift.z);
  geometry.translate(-pivot.x, -pivot.y, -pivot.z);
  geometry.scale(CM, CM, CM);
  parts.push({ node, material, geometry: mergeVertices(geometry, 1e-5) });
};
addPart("body", WOOD.body, "body");
addPart("rail", WOOD.rail, "body");
for (const piece of ["handguard", "grip", "stock", "mag"]) {
  addPart(`wood_${piece}`, WOOD[piece], piece === "mag" ? "mag_bakelite" : "wood_classic");
  addPart(`polymer_${piece}`, POLYMER[piece], piece === "mag" ? "mag_black" : "polymer_black", polymerShift);
}

// Boca do cano: média dos vértices do corpo no último centímetro à frente.
const bodyPositions = parts[0].geometry.getAttribute("position");
let minZ = Infinity;
for (let i = 0; i < bodyPositions.count; i++) minZ = Math.min(minZ, bodyPositions.getZ(i));
const muzzle = new THREE.Vector3(); let muzzleCount = 0;
for (let i = 0; i < bodyPositions.count; i++) {
  if (bodyPositions.getZ(i) > minZ + 0.01) continue;
  muzzle.x += bodyPositions.getX(i); muzzle.y += bodyPositions.getY(i); muzzleCount++;
}
muzzle.set(muzzle.x / muzzleCount, muzzle.y / muzzleCount, minZ);

// ---------- texturas ----------
const textureDir = fs.mkdtempSync(path.join(os.tmpdir(), "ak74-textures-"));
execFileSync(process.env.PYTHON || "python", [path.join(root, "scripts/games/fps/assets/ak74_textures.py"), texturesPath, textureDir], { stdio: "inherit" });

// ---------- GLB ----------
const glb = createGlb();
const materialIndex = new Map();
const materialNames = ["body", ...new Set(Object.values(SKINS).flatMap((skin) => [skin.furniture, skin.mag]))];
const texture = (file) => glb.addTexture(fs.readFileSync(path.join(textureDir, file)));
for (const name of materialNames) {
  materialIndex.set(name, glb.addMaterial({
    name,
    pbrMetallicRoughness: { baseColorTexture: { index: texture(`${name}_albedo.jpg`) }, metallicRoughnessTexture: { index: texture(`${name}_mr.jpg`) }, metallicFactor: 1, roughnessFactor: 1 },
    normalTexture: { index: texture(`${name}_normal.jpg`) },
  }));
}
for (const part of parts) glb.addMesh(part.node, part.geometry, materialIndex.get(part.material));

const skins = Object.fromEntries(Object.entries(SKINS).map(([id, skin]) => [id, { set: skin.set, furniture: materialIndex.get(skin.furniture), mag: materialIndex.get(skin.mag) }]));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, glb.toBuffer("ak74", { muzzle: muzzle.toArray().map((v) => +v.toFixed(4)), skins }));
fs.rmSync(textureDir, { recursive: true, force: true });

const triangles = parts.reduce((sum, part) => sum + part.geometry.index.count / 3, 0);
const length = parts.reduce((box, part) => box.union(new THREE.Box3().setFromBufferAttribute(part.geometry.getAttribute("position"))), new THREE.Box3()).getSize(new THREE.Vector3());
console.log(`ak74.glb: ${(fs.statSync(outPath).size / 1024 / 1024).toFixed(2)} MB, ${parts.length} peças, ${triangles} triângulos, ${length.toArray().map((v) => v.toFixed(2)).join(" × ")} m, boca do cano em ${muzzle.toArray().map((v) => v.toFixed(3))}`);
