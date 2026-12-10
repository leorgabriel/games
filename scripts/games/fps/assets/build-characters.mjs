// Converte os soldados de docs/referencias nos avatares dos dois times:
//   ct.glb  — Tactical Soldier 02 (docs/referencias/ct, FBX do Character Creator)
//   tr.glb  — Male Military Soldier (docs/referencias/Terror/Male+Military+Soldier.zip, FBX Mixamo)
//
//   npm run build:fps-assets
//
// Os dois vêm em pose T e sem animação útil. Aqui os braços são girados para uma pose de
// quem segura um fuzil e a malha é congelada nessa pose. Olhos, dentes, língua e afins somem;
// texturas viram JPEG pequenos.
//
// A malha não sai inteira: é cortada em peças — cabeça, tronco, dois braços e duas pernas —
// pelo osso que mais pesa em cada triângulo, e cada peça é gravada em volta do seu ponto de
// articulação. Com isso o jogo anima os avatares por código (pernas andando, cabeça olhando
// para onde a pessoa mira, braço dando o coice do tiro, corpo afundando ao agachar) sem
// precisar de esqueleto no arquivo nem de animação exportada.
//
// Saída: pés na origem, 1,83 m, olhando para -Z; nós chamados `parte__material`, com os
// pontos de articulação e as mãos em scene.extras.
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

/**
 * A que parte do corpo um osso pertende. Serve para os dois esqueletos: o do Character
 * Creator (CC_Base_R_Upperarm, CC_Base_L_Thigh...) e o do Mixamo (mixamorigRightArm,
 * mixamorigLeftUpLeg...). Clavícula e ombro ficam no tronco: girar o braço a partir dali
 * deformaria a gola.
 *
 * A perna é duas peças, coxa e canela, porque sem joelho não há como andar: girando a perna
 * inteira no quadril, o pé sobe 24 cm do chão num passo normal e o soldado parece flutuar.
 */
export function bodyPart(boneName) {
  const name = boneName.toLowerCase();
  const side = /(^|[^a-z])l([^a-z]|$)|left/.test(name) ? "L" : /(^|[^a-z])r([^a-z]|$)|right/.test(name) ? "R" : "";
  if (/head|neck|facial|eye|teeth|tongue|jaw/.test(name)) return "head";
  if (/thigh|upleg/.test(name)) return side ? `leg${side}` : "torso";
  if (/calf|shin|knee|foot|toe|leg/.test(name)) return side ? `shin${side}` : "torso";
  if (/clavicle|shoulder|breast/.test(name)) return "torso";
  if (/arm|hand|elbow|index|mid|ring|pinky|thumb/.test(name)) return side ? `arm${side}` : "torso";
  return "torso";
}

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

    // ---------- ossos que começam cada parte ----------
    // O pivô de uma parte é o osso mais alto dela cujo pai já é de outra parte: o ombro para o
    // braço, o quadril para a perna, a base do pescoço para a cabeça. Assim nenhuma lista de
    // nomes precisa ser mantida aqui — a hierarquia do esqueleto responde sozinha.
    const roots = new Map();
    const boneDepth = (node) => { let depth = 0; for (let up = node.parent; up; up = up.parent) if (up.isBone) depth++; return depth; };
    scene.traverse((node) => {
      if (!node.isBone) return;
      const part = bodyPart(node.name);
      if (part === "torso") return;
      let up = node.parent;
      while (up?.isBone && up.name === node.name) up = up.parent; // nós repetidos do FBX
      if (up?.isBone && bodyPart(up.name) === part) return;
      const depth = boneDepth(node);
      if (!roots.has(part) || depth < roots.get(part).depth) roots.set(part, { depth, node });
    });
    // Linha do quadril, no espaço do arquivo: a pele destes modelos é torta (boa parte de uma
    // coxa é dominada pelo osso da pelve, que é tronco), então o que está abaixo dela vale
    // como perna, do lado da coxa mais próxima.
    const at = (node) => new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    const hips = ["legL", "legR"].map((part) => roots.get(part)?.node)
      .filter(Boolean)
      .map((node) => ({ part: bodyPart(node.name), at: at(node) }));
    const hipLine = hips.length === 2 ? (hips[0].at.y + hips[1].at.y) / 2 : -Infinity;
    // Linha do joelho, por lado: o que estiver abaixo dela é canela.
    const kneeLine = Object.fromEntries(["L", "R"].map((side) => {
      const node = roots.get(`shin${side}`)?.node;
      return [`leg${side}`, node ? at(node).y : -Infinity];
    }));

    // ---------- malha congelada, cortada por material e por parte do corpo ----------
    // Cada pedaço é `material|parte`. O triângulo inteiro vai para a parte da maioria dos seus
    // três vértices: cortar por vértice rasgaria a malha em cada triângulo da junta.
    const chunks = new Map();
    const chunkFor = (key, part) => {
      const id = `${key}|${part}`;
      if (!chunks.has(id)) chunks.set(id, { key, part, position: [], uv: [] });
      return chunks.get(id);
    };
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

      // Parte de cada vértice: a do osso de maior peso na pele.
      const skinIndex = geometry.getAttribute("skinIndex"), skinWeight = geometry.getAttribute("skinWeight");
      const bones = object.isSkinnedMesh ? object.skeleton.bones : null;
      const vertexPart = new Array(position.count).fill("torso");
      if (bones && skinIndex && skinWeight) {
        for (let i = 0; i < position.count; i++) {
          let chosen = -1, weight = 0;
          for (let c = 0; c < 4; c++) {
            const w = skinWeight.getComponent(i, c);
            if (w > weight) { weight = w; chosen = skinIndex.getComponent(i, c); }
          }
          const bone = bones[chosen];
          if (bone) vertexPart[i] = bodyPart(bone.name);
          // As pernas são cortadas pelo plano do quadril, e não pelos pesos da pele: nestes
          // modelos o osso da coxa direita domina até acima do quadril e o da esquerda não,
          // o que faria uma perna girar de um ponto e a outra de outro. Abaixo da linha, perna
          // (a mais perto no eixo X); acima dela, tronco.
          const leg = /^(leg|shin)[LR]$/.test(vertexPart[i]);
          if (baked[i * 3 + 1] < hipLine) {
            const lado = hips.reduce((best, hip) =>
              Math.abs(baked[i * 3] - hip.at.x) < Math.abs(baked[i * 3] - best.at.x) ? hip : best).part;
            vertexPart[i] = baked[i * 3 + 1] < kneeLine[lado] ? `shin${lado.slice(-1)}` : lado;
          } else if (leg) vertexPart[i] = "torso";
        }
      }

      for (const group of groups) {
        const name = materials[group.materialIndex ?? 0]?.name ?? "default";
        const key = character.textures[name] ? name : character.textures["*"] ? "*" : null;
        if (!key) continue;
        for (let i = group.start; i + 2 < group.start + group.count; i += 3) {
          const triangle = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
          const votes = triangle.map((v) => vertexPart[v]);
          const part = votes.find((candidate) => votes.filter((other) => other === candidate).length >= 2) ?? votes[0];
          const target = chunkFor(key, part);
          for (const v of triangle) {
            target.position.push(baked[v * 3], baked[v * 3 + 1], baked[v * 3 + 2]);
            target.uv.push(uv ? uv.getX(v) : 0, uv ? uv.getY(v) : 0);
          }
        }
      }
    });

    // ---------- enquadramento ----------
    const bounds = new THREE.Box3();
    for (const part of chunks.values()) for (let i = 0; i < part.position.length; i += 3) bounds.expandByPoint(vertex.set(part.position[i], part.position[i + 1], part.position[i + 2]));
    const scale = HEIGHT / (bounds.max.y - bounds.min.y);
    const center = bounds.getCenter(new THREE.Vector3());
    // Olha para +Z no arquivo; o jogo quer -Z: gira 180° (x e z trocam de sinal).
    const place = (p) => [-(p.x - center.x) * scale, (p.y - bounds.min.y) * scale, -(p.z - center.z) * scale];
    const handAt = (name) => place(new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld)).map((v) => +v.toFixed(3));

    // ---------- pontos de articulação, já no enquadramento final ----------
    const pivots = {};
    for (const [part, { node }] of roots) {
      pivots[part] = place(new THREE.Vector3().setFromMatrixPosition(node.matrixWorld)).map((v) => +v.toFixed(4));
    }
    // O tronco gira na cintura, no meio dos dois quadris — não nos pés. Sem isto, inclinar o
    // corpo para a frente jogaria a cabeça meio metro à frente em vez de curvar as costas.
    pivots.torso = pivots.legL && pivots.legR
      ? [0, 1, 2].map((axis) => +((pivots.legL[axis] + pivots.legR[axis]) / 2).toFixed(4))
      : [0, 0, 0];
    for (const part of chunks.values()) if (!pivots[part.part]) pivots[part.part] = [0, 0, 0];

    // ---------- texturas ----------
    const materialKeys = [...new Set([...chunks.values()].map((part) => part.key))];
    const jobs = materialKeys.map((key) => {
      const spec = character.textures[key];
      return { name: `${character.id}_${key === "*" ? "body" : key}`, size: spec.size, albedo: typeof spec.file === "function" ? spec.file() : spec.file };
    });
    fs.writeFileSync(path.join(work, `${character.id}.json`), JSON.stringify(jobs));
    const texDir = path.join(work, `${character.id}-tex`);
    execFileSync("python", [path.join(here, "fps_textures.py"), path.join(work, `${character.id}.json`), texDir], { stdio: "inherit" });

    const glb = createGlb();
    let triangles = 0;
    // Um material por textura, compartilhado pelas peças que usam a mesma: a camisa do tronco
    // e a dos braços são o mesmo material, em nós diferentes.
    const materials = new Map();
    materialKeys.forEach((key, i) => {
      const texture = glb.addTexture(fs.readFileSync(path.join(texDir, `${jobs[i].name}_albedo.jpg`)));
      materials.set(key, glb.addMaterial({ name: key === "*" ? "body" : key, pbrMetallicRoughness: { baseColorTexture: { index: texture }, metallicFactor: 0, roughnessFactor: 0.85 },
        extras: { clothes: character.clothes.includes(key) } }));
    });
    const counts = {};
    for (const part of [...chunks.values()].sort((a, b) => a.part.localeCompare(b.part))) {
      const pivot = pivots[part.part];
      const positions = new Float32Array(part.position.length);
      for (let p = 0; p < part.position.length; p += 3) {
        const placed = place(vertex.set(part.position[p], part.position[p + 1], part.position[p + 2]));
        // Gravada em volta do pivô: no jogo a peça é um nó posicionado nele, que só gira.
        positions.set([placed[0] - pivot[0], placed[1] - pivot[1], placed[2] - pivot[2]], p);
      }
      let geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(part.uv), 2));
      geometry = mergeVertices(geometry, 1e-6);
      geometry.computeVertexNormals();
      triangles += geometry.index.count / 3;
      counts[part.part] = (counts[part.part] ?? 0) + geometry.index.count / 3;
      glb.addMesh(`${part.part}__${part.key === "*" ? "body" : part.key}`, geometry, materials.get(part.key));
    }
    const extras = {
      team: character.team, height: HEIGHT, parts: pivots,
      rightHand: handAt(character.bones.rightHand), leftHand: handAt(character.bones.leftHand),
    };
    const outPath = path.join(outDir, `${character.id}.glb`);
    fs.writeFileSync(outPath, glb.toBuffer(character.id, extras));
    console.log(`${character.id}.glb: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${triangles} triângulos em ${chunks.size} nós, mão direita ${extras.rightHand}`);
    console.log(`  peças: ${Object.entries(counts).map(([name, n]) => `${name} ${n}`).join(", ")}`);
    console.log(`  pivôs: ${Object.entries(pivots).filter(([name]) => name !== "torso").map(([name, p]) => `${name} ${p.join("/")}`).join(", ")}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
