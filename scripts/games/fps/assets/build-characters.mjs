// Converte os soldados de docs/referencias nos avatares dos dois times:
//   ct.glb  — Tactical Soldier 02 (docs/referencias/ct, FBX do Character Creator)
//   tr.glb  — Male Military Soldier (docs/referencias/Terror/Male+Military+Soldier.zip, FBX Mixamo)
//
//   npm run build:fps-assets
//
// Os dois vêm em pose T e sem animação útil. Aqui os braços são girados para uma pose de
// quem segura um fuzil e a malha é congelada nessa pose (os avatares são estátuas que
// deslizam, como antes). Olhos, dentes, língua e afins somem; texturas viram JPEG pequenos.
// Saída: pés na origem, 1,83 m, olhando para -Z; mãos em scene.extras.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGlb, loadFbxTools } from "./glb.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const ref = (...parts) => path.join(root, "docs/referencias", ...parts);
const outDir = path.join(root, "client/public/models/fps");
const { THREE, mergeVertices, parseFbx } = await loadFbxTools(root);

/** Altura do jogador em pé no servidor (72 unidades do CS), para casar com as hitboxes. */
const HEIGHT = 1.8288;

const work = fs.mkdtempSync(path.join(os.tmpdir(), "fps-characters-"));

/** O FBX do terrorista vem dentro do zip; extrai só o necessário (Python, sem dependências). */
function unzipTerror() {
  const target = path.join(work, "terror");
  execFileSync("python", ["-c", `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
for name in z.namelist():
    if name.startswith("Male Military Soldier/") and (name.endswith("Militry.fbx") or name.endswith("Character_Diffuse.png")):
        z.extract(name, sys.argv[2])
`, ref("Terror/Male+Military+Soldier.zip"), target]);
  return path.join(target, "Male Military Soldier");
}

const CT_MAP = (name) => ref("ct/Maps/Maps", `${name}_Diffuse.png`);

// Pose de quem segura o fuzil na altura do peito. Direções no espaço do modelo original
// (olhando para +Z, esquerda do personagem em +X), aplicadas osso a osso, do ombro para a mão.
// A mão esquerda vai à frente e para o centro (guarda-mão); a direita fica no peito (punho).
const POSE = {
  rightUpper: [-0.3, -0.88, 0.25], rightFore: [0.45, 0.1, 0.88],
  leftUpper: [0.05, -0.5, 0.86], leftFore: [-0.62, 0.12, 0.78],
};

const CHARACTERS = [
  {
    id: "ct", team: "ct",
    source: () => ref("ct/Tactical_Soldier_02.Fbx(1).fbx"),
    skip: /^CC_Base_(Tongue|TearLine|EyeOcclusion|Teeth|Eye)$/,
    // O antebraço do Character Creator pesa diferente: sobe um pouco para as mãos irem ao peito.
    pose: { rightFore: [0.45, 0.32, 0.83], leftFore: [-0.6, 0.35, 0.72] },
    bones: { rightUpper: "CC_Base_R_Upperarm", rightFore: "CC_Base_R_Forearm", rightHand: "CC_Base_R_Hand", leftUpper: "CC_Base_L_Upperarm", leftFore: "CC_Base_L_Forearm", leftHand: "CC_Base_L_Hand" },
    // material no arquivo -> textura e lado
    textures: {
      Shirt_02: { file: CT_MAP("Shirt_02"), size: 1024 }, Pants_LP3: { file: CT_MAP("Pants_LP3"), size: 1024 },
      Hat_LP3: { file: CT_MAP("Hat_LP3"), size: 512 }, Glass_LP2: { file: CT_MAP("Glass_LP2"), size: 256 },
      Std_Skin_Head: { file: ref("ct/Maps/Maps/Std_Skin_Head_Diffuse.jpg"), size: 512 },
      Std_Skin_Body: { file: ref("ct/Maps/Maps/Std_Skin_Body_Diffuse.jpg"), size: 256 },
      Std_Skin_Arm: { file: ref("ct/Maps/Maps/Std_Skin_Arm_Diffuse.jpg"), size: 512 },
    },
    // Roupa ganha a cor do time no jogo; pele e óculos não.
    clothes: ["Shirt_02", "Pants_LP3", "Hat_LP3"],
  },
  {
    id: "tr", team: "tr",
    source: () => { const dir = unzipTerror(); return path.join(dir, "Model/Militry.fbx"); },
    textureDir: () => path.join(work, "terror/Male Military Soldier/Textures"),
    skip: /^$/,
    bones: { rightUpper: "mixamorigRightArm", rightFore: "mixamorigRightForeArm", rightHand: "mixamorigRightHand", leftUpper: "mixamorigLeftArm", leftFore: "mixamorigLeftForeArm", leftHand: "mixamorigLeftHand" },
    textures: { "*": { file: () => path.join(work, "terror/Male Military Soldier/Textures/Character_Diffuse.png"), size: 1024 } },
    clothes: ["*"],
  },
];

const only = process.argv.slice(2);
try {
  for (const character of CHARACTERS) {
    if (only.length && !only.includes(character.id)) continue;
    const scene = parseFbx(fs.readFileSync(character.source()));
    scene.updateMatrixWorld(true);
    const bone = (name) => { let found; scene.traverse((o) => { if (!found && o.isBone && o.name === name) found = o; }); if (!found) throw new Error(`osso ausente: ${name}`); return found; };

    // ---------- pose ----------
    const child = (b) => b.children.find((c) => c.isBone);
    const aim = (name, direction) => {
      const b = bone(name), next = child(b);
      b.updateMatrixWorld(true);
      const from = new THREE.Vector3().setFromMatrixPosition(next.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(b.matrixWorld)).normalize();
      const to = new THREE.Vector3(...direction).normalize();
      const turn = new THREE.Quaternion().setFromUnitVectors(from, to);
      const world = b.getWorldQuaternion(new THREE.Quaternion());
      const parent = b.parent.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.copy(parent.invert().multiply(turn).multiply(world));
      b.updateMatrixWorld(true);
    };
    for (const key of ["rightUpper", "rightFore", "leftUpper", "leftFore"]) aim(character.bones[key], character.pose?.[key] ?? POSE[key]);
    scene.updateMatrixWorld(true);

    // ---------- malha congelada, por material ----------
    const parts = new Map();
    const vertex = new THREE.Vector3();
    scene.traverse((object) => {
      if (!object.isMesh || character.skip.test(object.name)) return;
      const geometry = object.geometry;
      const position = geometry.getAttribute("position"), uv = geometry.getAttribute("uv");
      const index = geometry.index;
      const count = index ? index.count : position.count;
      const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
      const materials = [object.material].flat();
      const baked = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i);
        if (object.isSkinnedMesh) object.applyBoneTransform(i, vertex);
        vertex.applyMatrix4(object.matrixWorld);
        baked.set([vertex.x, vertex.y, vertex.z], i * 3);
      }
      for (const group of groups) {
        const name = materials[group.materialIndex ?? 0]?.name ?? "default";
        const key = character.textures[name] ? name : character.textures["*"] ? "*" : null;
        if (!key) continue;
        if (!parts.has(key)) parts.set(key, { position: [], uv: [] });
        const target = parts.get(key);
        for (let i = group.start; i < group.start + group.count; i++) {
          const v = index ? index.getX(i) : i;
          target.position.push(baked[v * 3], baked[v * 3 + 1], baked[v * 3 + 2]);
          target.uv.push(uv ? uv.getX(v) : 0, uv ? uv.getY(v) : 0);
        }
      }
    });

    // ---------- enquadramento ----------
    const bounds = new THREE.Box3();
    for (const part of parts.values()) for (let i = 0; i < part.position.length; i += 3) bounds.expandByPoint(vertex.set(part.position[i], part.position[i + 1], part.position[i + 2]));
    const scale = HEIGHT / (bounds.max.y - bounds.min.y);
    const center = bounds.getCenter(new THREE.Vector3());
    // Olha para +Z no arquivo; o jogo quer -Z: gira 180° (x e z trocam de sinal).
    const place = (p) => [-(p.x - center.x) * scale, (p.y - bounds.min.y) * scale, -(p.z - center.z) * scale];
    const handAt = (name) => place(new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld)).map((v) => +v.toFixed(3));

    // ---------- texturas ----------
    const jobs = [...parts.keys()].map((key) => {
      const spec = character.textures[key];
      return { name: `${character.id}_${key === "*" ? "body" : key}`, size: spec.size, albedo: typeof spec.file === "function" ? spec.file() : spec.file };
    });
    fs.writeFileSync(path.join(work, `${character.id}.json`), JSON.stringify(jobs));
    const texDir = path.join(work, `${character.id}-tex`);
    execFileSync("python", [path.join(here, "fps_textures.py"), path.join(work, `${character.id}.json`), texDir], { stdio: "inherit" });

    const glb = createGlb();
    let triangles = 0;
    [...parts.entries()].forEach(([key, part], i) => {
      const texture = glb.addTexture(fs.readFileSync(path.join(texDir, `${jobs[i].name}_albedo.jpg`)));
      const material = glb.addMaterial({ name: key === "*" ? "body" : key, pbrMetallicRoughness: { baseColorTexture: { index: texture }, metallicFactor: 0, roughnessFactor: 0.85 },
        extras: { clothes: character.clothes.includes(key) } });
      const positions = new Float32Array(part.position.length);
      for (let p = 0; p < part.position.length; p += 3) positions.set(place(vertex.set(part.position[p], part.position[p + 1], part.position[p + 2])), p);
      let geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(part.uv), 2));
      geometry = mergeVertices(geometry, 1e-6);
      geometry.computeVertexNormals();
      triangles += geometry.index.count / 3;
      glb.addMesh(key === "*" ? "body" : key, geometry, material);
    });
    const extras = { team: character.team, height: HEIGHT, rightHand: handAt(character.bones.rightHand), leftHand: handAt(character.bones.leftHand) };
    const outPath = path.join(outDir, `${character.id}.glb`);
    fs.writeFileSync(outPath, glb.toBuffer(character.id, extras));
    console.log(`${character.id}.glb: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${triangles} triângulos, mão direita ${extras.rightHand}, esquerda ${extras.leftHand}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
