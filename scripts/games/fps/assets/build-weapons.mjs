// Converte as armas de docs/referencias/arma nos GLBs leves usados pelo FPS:
//   m4.glb (M4 Colt, OBJ + texturas do GLB original), cheytac.glb (CheyTac M200, FBX) e
//   remington.glb (Remington modelo 31, FBX). A AK continua em build-ak74.mjs.
//
//   npm run build:fps-assets
//
// Cada arma sai no mesmo enquadramento da AK: em metros, cano para -Z, cima em +Y, origem
// no eixo do cano à altura do punho. A boca do cano vai em scene.extras.muzzle.
// As texturas 2K/4K viram JPEG de 1024 px (normal) e 512 px (metal/rugosidade) via fps_textures.py.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGlb, loadFbxTools } from "./glb.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const ref = (...parts) => path.join(root, "docs/referencias/arma", ...parts);
const outDir = path.join(root, "client/public/models/fps");
const { THREE, mergeVertices, parseFbx } = await loadFbxTools(root);
const { OBJLoader } = await import(pathToFileURL(path.join(root, "node_modules/three/examples/jsm/loaders/OBJLoader.js")).href);

/** Lê as imagens embutidas num GLB (a M4 só traz as texturas dentro dele). */
function glbImages(file, dir) {
  const buffer = fs.readFileSync(file);
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString());
  const bin = 20 + jsonLength + 8;
  const found = {};
  for (const image of json.images ?? []) {
    const view = json.bufferViews[image.bufferView];
    const target = path.join(dir, `${image.name}.${image.mimeType.split("/")[1]}`);
    fs.writeFileSync(target, buffer.subarray(bin + (view.byteOffset ?? 0), bin + (view.byteOffset ?? 0) + view.byteLength));
    found[image.name] = target;
  }
  return found;
}

const AWP_TEX = (part, map) => ref("AWP/texture/texture/texture 2k", `LP_${part}_${map}.png`);
const REM_TEX = (map) => ref("12/Textures/Remington_02", `remington_02_${map}.png`);

/**
 * `length`: comprimento real em metros. `axis`: eixo do comprimento no arquivo e o de cima.
 * `gripAt`: posição do punho, como fração do comprimento a partir da boca do cano.
 * `flipUp`: o arquivo vem de cabeça para baixo. `textures`: nome do material no arquivo -> trabalho de textura.
 * `skipMeshes`: peças descartadas pelo nome. `dropBoxes`: caixas (já no enquadramento final) cujos triângulos saem.
 */
const WEAPONS = [
  {
    id: "m4", source: ref("M4/M4Colt.obj"), length: 0.84, axis: { length: "x", up: "y" }, gripAt: 0.74,
    textures: (dir) => {
      const images = glbImages(ref("M4/M4Colt.glb"), dir);
      const job = (name, key) => ({ name, size: 1024, mrSize: 512, albedo: images[`${key}_BaseColor`], normal: images[`${key}_Normal`], mr: images[`${key}_Metallic-${key}_Roughness`] });
      return { Base: job("m4_body", "Base"), Magazin: job("m4_mag", "Magazin"), Visier: job("m4_sight", "Visier") };
    },
  },
  {
    id: "cheytac", source: ref("AWP/CheyTac.fbx/Cheytac3.6.fbx"), length: 1.4, axis: { length: "z", up: "y" }, gripAt: 0.8,
    // Bipé e monopé abertos e três cartuchos de vitrine: atrapalham a arma na mão.
    skipMeshes: /^(Cylinder034_low|Cylinder008_low|Cylinder038_low|Cylinder011_low001|Cylinder043_low|Cylinder044_low002)$/,
    textures: () => Object.fromEntries(["korpus", "opticc", "priklad"].map((part) => [part,
      { name: `cheytac_${part}`, size: 1024, mrSize: 512, albedo: AWP_TEX(part, "BaseColor"), normal: AWP_TEX(part, "Normal"), metallic: AWP_TEX(part, "Metallic"), roughness: AWP_TEX(part, "Roughness") }])),
  },
  {
    id: "remington", source: ref("12/Remington_model_31_FBX/Remington_model_M31.fbx"), length: 1.15, axis: { length: "z", up: "y" }, gripAt: 0.7,
    // Cartucho solto deitado embaixo da arma, na mesma malha.
    dropBoxes: [{ min: [-1, -1, -0.3], max: [1, -0.11, 0.0] }],
    textures: () => ({ remington_02_mat: { name: "remington", size: 1024, mrSize: 512, albedo: REM_TEX("BaseColor"), normal: REM_TEX("Normal"), metallic: REM_TEX("Metallic"), roughness: REM_TEX("Roughness") } }),
  },
];

const only = process.argv.slice(2);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "fps-weapons-"));
try {
  for (const weapon of WEAPONS) {
    if (only.length && !only.includes(weapon.id)) continue;
    const scene = weapon.source.toLowerCase().endsWith(".fbx") ? parseFbx(fs.readFileSync(weapon.source)) : new OBJLoader().parse(fs.readFileSync(weapon.source, "utf8"));
    scene.updateMatrixWorld(true);

    // ---------- triângulos no mundo, agrupados por material ----------
    const byMaterial = new Map();
    const vertex = new THREE.Vector3(), normal = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3();
    const meshes = [];
    scene.traverse((object) => {
      if (!object.isMesh || weapon.skipMeshes?.test(object.name)) return;
      meshes.push(object);
      const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry;
      const position = geometry.getAttribute("position"), normals = geometry.getAttribute("normal"), uv = geometry.getAttribute("uv");
      if (!position?.count || !uv) return;
      normalMatrix.getNormalMatrix(object.matrixWorld);
      const materials = [object.material].flat();
      const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: position.count, materialIndex: 0 }];
      for (const group of groups) {
        const name = materials[group.materialIndex ?? 0]?.name ?? "default";
        if (!byMaterial.has(name)) byMaterial.set(name, { position: [], normal: [], uv: [] });
        const target = byMaterial.get(name);
        for (let i = group.start; i < group.start + group.count; i++) {
          vertex.fromBufferAttribute(position, i);
          if (object.isSkinnedMesh) object.applyBoneTransform(i, vertex);
          vertex.applyMatrix4(object.matrixWorld);
          normal.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix).normalize();
          target.position.push(vertex.x, vertex.y, vertex.z);
          target.owner ??= []; if (i % 3 === 0) target.owner.push(object.name);
          target.normal.push(normal.x, normal.y, normal.z);
          target.uv.push(uv.getX(i), uv.getY(i));
        }
      }
    });

    // ---------- eixos: comprimento -> Z, cima -> Y ----------
    const AXES = { x: 0, y: 1, z: 2 };
    const L = AXES[weapon.axis.length], U = AXES[weapon.axis.up], W = 3 - L - U;
    const all = [...byMaterial.values()].flatMap((part) => part.position);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < all.length; i += 3) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], all[i + a]); max[a] = Math.max(max[a], all[i + a]); }
    const span = max[L] - min[L];
    // A boca é a ponta mais fina: compara a altura das fatias nas duas pontas.
    const slice = (from, to) => {
      let low = Infinity, high = -Infinity;
      for (let i = 0; i < all.length; i += 3) {
        const t = (all[i + L] - min[L]) / span;
        if (t >= from && t <= to) { low = Math.min(low, all[i + U]); high = Math.max(high, all[i + U]); }
      }
      return { low, high, height: high - low };
    };
    const startEnd = slice(0, 0.04), finishEnd = slice(0.96, 1);
    const muzzleAtMin = startEnd.height < finishEnd.height;
    const barrel = muzzleAtMin ? startEnd : finishEnd;
    const barrelY = (barrel.low + barrel.high) / 2;
    const scale = weapon.length / span;
    // Rotação pura (sem espelhar): Z = da boca para a coronha, Y = cima, X = Y × Z (direita).
    const eZ = [0, 0, 0]; eZ[L] = muzzleAtMin ? 1 : -1;
    const eY = [0, 0, 0]; eY[U] = weapon.flipUp ? -1 : 1;
    const eX = [eY[1] * eZ[2] - eY[2] * eZ[1], eY[2] * eZ[0] - eY[0] * eZ[2], eY[0] * eZ[1] - eY[1] * eZ[0]];
    const dot = (v, e) => v[0] * e[0] + v[1] * e[1] + v[2] * e[2];
    const origin = [0, 0, 0];
    origin[L] = muzzleAtMin ? min[L] + weapon.gripAt * span : max[L] - weapon.gripAt * span;
    origin[U] = barrelY; origin[W] = (min[W] + max[W]) / 2;
    const place = (p) => { const d = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]; return [dot(d, eX) * scale, dot(d, eY) * scale, dot(d, eZ) * scale]; };
    const turn = (n) => [dot(n, eX), dot(n, eY), dot(n, eZ)];

    // Peças soltas do arquivo (cartuchos de vitrine, bipé aberto): fora pelo centro do triângulo.
    const dropped = (a, b, c) => (weapon.dropBoxes ?? []).some((box) => {
      const center = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
      return center.every((v, k) => v >= box.min[k] && v <= box.max[k]);
    });
    if (process.env.LIST) {
      const boxes = new Map();
      for (const part of byMaterial.values()) for (let t = 0; t < part.position.length / 9; t++) {
        const name = part.owner[t];
        const box = boxes.get(name) ?? { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], tris: 0 };
        for (let k = 0; k < 3; k++) { const p = place(part.position.slice(t * 9 + k * 3, t * 9 + k * 3 + 3)); for (let a = 0; a < 3; a++) { box.min[a] = Math.min(box.min[a], p[a]); box.max[a] = Math.max(box.max[a], p[a]); } }
        box.tris++; boxes.set(name, box);
      }
      for (const [name, box] of boxes) console.log(`  ${name.padEnd(24)} ${String(box.tris).padStart(6)}  x ${box.min[0].toFixed(3)}..${box.max[0].toFixed(3)}  y ${box.min[1].toFixed(3)}..${box.max[1].toFixed(3)}  z ${box.min[2].toFixed(3)}..${box.max[2].toFixed(3)}`);
      continue;
    }

    // ---------- texturas ----------
    const jobs = weapon.textures(work);
    const jobList = Object.values(jobs);
    const texDir = path.join(work, weapon.id);
    fs.writeFileSync(path.join(work, `${weapon.id}.json`), JSON.stringify(jobList));
    execFileSync("python", [path.join(path.dirname(fileURLToPath(import.meta.url)), "fps_textures.py"), path.join(work, `${weapon.id}.json`), texDir], { stdio: "inherit" });

    const glb = createGlb();
    let triangles = 0;
    for (const [name, part] of byMaterial) {
      const job = jobs[name];
      if (!job) { console.warn(`  material sem textura ignorado: ${name}`); continue; }
      const read = (suffix) => { const file = path.join(texDir, `${job.name}_${suffix}.jpg`); return fs.existsSync(file) ? glb.addTexture(fs.readFileSync(file)) : undefined; };
      const albedo = read("albedo"), normalTex = read("normal"), mr = read("mr");
      const material = glb.addMaterial({
        name: job.name,
        pbrMetallicRoughness: { baseColorTexture: { index: albedo }, ...(mr !== undefined ? { metallicRoughnessTexture: { index: mr } } : {}), metallicFactor: 1, roughnessFactor: 1 },
        ...(normalTex !== undefined ? { normalTexture: { index: normalTex } } : {}),
      });
      const keep = [];
      for (let t = 0; t < part.position.length / 9; t++) {
        const corner = (k) => place(part.position.slice(t * 9 + k * 3, t * 9 + k * 3 + 3));
        if (!dropped(corner(0), corner(1), corner(2))) keep.push(t);
      }
      const positions = new Float32Array(keep.length * 9);
      const normals = new Float32Array(keep.length * 9);
      const uvs = new Float32Array(keep.length * 6);
      for (const [n, t] of keep.entries()) for (let k = 0; k < 3; k++) {
        const i = (t * 3 + k) * 3, o = (n * 3 + k) * 3;
        positions.set(place([part.position[i], part.position[i + 1], part.position[i + 2]]), o);
        normals.set(turn([part.normal[i], part.normal[i + 1], part.normal[i + 2]]), o);
        uvs.set([part.uv[(t * 3 + k) * 2], part.uv[(t * 3 + k) * 2 + 1]], (n * 3 + k) * 2);
      }
      let geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      geometry = mergeVertices(geometry, 1e-5);
      triangles += geometry.index.count / 3;
      glb.addMesh(job.name, geometry, material);
    }
    const muzzle = [0, 0, -weapon.gripAt * weapon.length].map((v) => +v.toFixed(4));
    const outPath = path.join(outDir, `${weapon.id}.glb`);
    fs.writeFileSync(outPath, glb.toBuffer(weapon.id, { muzzle, length: weapon.length }));
    console.log(`${weapon.id}.glb: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${triangles} triângulos, boca em ${muzzle}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
