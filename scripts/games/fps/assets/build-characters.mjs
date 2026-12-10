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
// A malha sai inteira, com o esqueleto junto e os pesos da pele de cada vértice. O jogo
// anima os avatares por código (pernas andando, cabeça olhando para onde a pessoa mira,
// braço dando o coice do tiro, corpo afundando ao agachar) girando osso, e a pele acompanha
// sem emenda. Antes a malha saía cortada em peças rígidas e cada junta abria um rasgo —
// virilha e joelho eram os piores.
//
// A pose dos braços é gravada nos ossos, e as matrizes inversas vêm do repouso guardado
// antes de posar: é a diferença entre as duas que faz a pose aparecer.
//
// Saída: pés na origem, 1,83 m, olhando para -Z; uma malha por textura, o esqueleto, e em
// scene.extras o nome do osso de cada junta que o jogo move.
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
    // ---------- malha e esqueleto, antes de posar ----------
    // A pele é gravada como o arquivo a trouxe, em repouso, e a pose vai para os ossos. Por
    // isso o vértice e as matrizes de repouso são medidos aqui, antes de mexer nos braços:
    // é a diferença entre repouso e pose que o jogo reconstrói ao desenhar.
    const skins = [];
    scene.traverse((object) => { if (object.isMesh && !character.skip.test(object.name)) skins.push(object); });
    // O esqueleto inteiro, da árvore da cena: cada malha traz só os ossos que a pele dela usa
    // (a camisa 27, a calça 26), e montar a lista pela união dos pedaços deixa osso sem pai —
    // o esqueleto sai achatado e o corpo desmonta.
    const bones = [];
    const boneIndex = new Map();
    scene.traverse((object) => {
      if (!object.isBone || boneIndex.has(object.uuid)) return;
      boneIndex.set(object.uuid, bones.length);
      bones.push(object);
    });
    if (!bones.length) throw new Error(`${character.id}: malha sem esqueleto`);
    const restBones = bones.map((b) => b.matrixWorld.clone());
    const restVertices = new Map();
    for (const mesh of skins) {
      const position = mesh.geometry.getAttribute("position");
      const baked = new Float32Array(position.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i);
        if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, v);
        v.applyMatrix4(mesh.matrixWorld);
        baked.set([v.x, v.y, v.z], i * 3);
      }
      restVertices.set(mesh, baked);
    }

    for (const key of ["rightUpper", "rightFore", "leftUpper", "leftFore"]) aim(character.bones[key], character.pose?.[key] ?? POSE[key]);
    scene.updateMatrixWorld(true);

    // ---------- juntas que o jogo move ----------
    // O osso de uma junta é o mais alto da sua parte cujo pai já é de outra parte: o ombro
    // para o braço, o quadril para a coxa, a base do pescoço para a cabeça. Assim nenhuma
    // lista de nomes precisa ser mantida aqui — a hierarquia responde sozinha, e a mesma
    // regra serve para o esqueleto do Character Creator e para o do Mixamo.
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
    const jointBone = (part) => roots.get(part)?.node;
    // Quadril: o osso mais baixo da hierarquia que ainda segura as duas coxas e a cabeça. É
    // ele que sobe e desce na passada, levando o corpo inteiro junto.
    const ancestors = (node) => { const list = []; for (let up = node; up; up = up.parent) if (up.isBone) list.push(up); return list; };
    const chainTo = (part) => {
      const node = jointBone(part);
      if (!node) throw new Error(`${character.id}: junta ${part} não encontrada`);
      return ancestors(node);
    };
    const headChain = chainTo("head");
    const pelvis = (() => {
      const outras = ["legL", "legR"].map((part) => new Set(chainTo(part).map((b) => b.uuid)));
      // Percorrendo a cabeça para cima, o primeiro que também segura as duas coxas é o quadril.
      const achado = headChain.find((b) => outras.every((set) => set.has(b.uuid)));
      if (!achado) throw new Error(`${character.id}: quadril não encontrado`);
      return achado;
    })();
    // Coluna: o osso logo acima do quadril no caminho da cabeça. Girar este curva o corpo na
    // cintura, que é onde um corpo curva.
    const spine = headChain[headChain.indexOf(pelvis) - 1] ?? pelvis;
    const joints = {
      hips: pelvis.name, spine: spine.name,
      head: jointBone("head")?.name, armL: jointBone("armL")?.name, armR: jointBone("armR")?.name,
      legL: jointBone("legL")?.name, legR: jointBone("legR")?.name,
      shinL: jointBone("shinL")?.name, shinR: jointBone("shinR")?.name,
      handR: character.bones.rightHand, handL: character.bones.leftHand,
    };
    for (const [name, value] of Object.entries(joints)) if (!value) throw new Error(`${character.id}: junta ${name} não encontrada`);

    // ---------- malha em repouso, agrupada por textura ----------
    // Um pedaço por textura, com os pesos da pele que o arquivo já traz. O triângulo não
    // precisa mais escolher um lado do corpo: quem decide a que osso cada vértice obedece é o
    // peso, e um vértice obedece a até quatro.
    const chunks = new Map();
    const chunkFor = (key) => {
      if (!chunks.has(key)) chunks.set(key, { key, position: [], uv: [], joint: [], weight: [] });
      return chunks.get(key);
    };
    const vertex = new THREE.Vector3();
    const restAt = restBones.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
    for (const mesh of skins) {
      const geometry = mesh.geometry;
      const rest = restVertices.get(mesh);
      const uv = geometry.getAttribute("uv");
      const index = geometry.index;
      const count = index ? index.count : geometry.getAttribute("position").count;
      const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
      const materials = [mesh.material].flat();
      const skinIndex = geometry.getAttribute("skinIndex"), skinWeight = geometry.getAttribute("skinWeight");
      const remap = (mesh.skeleton?.bones ?? []).map((b) => boneIndex.get(b.uuid) ?? 0);
      // Malha sem pele (um boné solto, por exemplo) gruda inteira no osso mais próximo de
      // cada vértice: é o bastante para ela acompanhar a cabeça ou a mão.
      const nearest = (i) => {
        vertex.set(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]);
        let best = 0, dist = Infinity;
        restAt.forEach((at, b) => { const d = at.distanceToSquared(vertex); if (d < dist) { dist = d; best = b; } });
        return best;
      };
      for (const group of groups) {
        const name = materials[group.materialIndex ?? 0]?.name ?? "default";
        const key = character.textures[name] ? name : character.textures["*"] ? "*" : null;
        if (!key) continue;
        const target = chunkFor(key);
        for (let i = group.start; i + 2 < group.start + group.count; i += 3) {
          for (let k = 0; k < 3; k++) {
            const v = index ? index.getX(i + k) : i + k;
            target.position.push(rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]);
            target.uv.push(uv ? uv.getX(v) : 0, uv ? uv.getY(v) : 0);
            if (skinIndex && skinWeight) {
              for (let c = 0; c < 4; c++) {
                target.joint.push(remap[skinIndex.getComponent(v, c)] ?? 0);
                target.weight.push(skinWeight.getComponent(v, c));
              }
            } else {
              target.joint.push(nearest(v), 0, 0, 0);
              target.weight.push(1, 0, 0, 0);
            }
          }
        }
      }
    }

    // ---------- enquadramento ----------
    // Medido na malha em repouso: com os braços à frente, o meio da caixa iria para a frente
    // junto e o soldado acabaria uns centímetros atrás da própria hitbox.
    const bounds = new THREE.Box3();
    for (const part of chunks.values()) for (let i = 0; i < part.position.length; i += 3) bounds.expandByPoint(vertex.set(part.position[i], part.position[i + 1], part.position[i + 2]));
    const scale = HEIGHT / (bounds.max.y - bounds.min.y);
    const center = bounds.getCenter(new THREE.Vector3());
    // Olha para +Z no arquivo; o jogo quer -Z: gira 180° (x e z trocam de sinal).
    const place = (p) => [-(p.x - center.x) * scale, (p.y - bounds.min.y) * scale, -(p.z - center.z) * scale];
    // O mesmo enquadramento como matriz, para levar o esqueleto junto com a pele.
    const placeMatrix = new THREE.Matrix4().makeTranslation(center.x * scale, -bounds.min.y * scale, center.z * scale)
      .multiply(new THREE.Matrix4().makeScale(-scale, scale, -scale));
    const handAt = (name) => place(new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld)).map((v) => +v.toFixed(3));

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
    // Um material por textura.
    const materials = new Map();
    materialKeys.forEach((key, i) => {
      const texture = glb.addTexture(fs.readFileSync(path.join(texDir, `${jobs[i].name}_albedo.jpg`)));
      materials.set(key, glb.addMaterial({ name: key === "*" ? "body" : key, pbrMetallicRoughness: { baseColorTexture: { index: texture }, metallicFactor: 0, roughnessFactor: 0.85 },
        extras: { clothes: character.clothes.includes(key) } }));
    });
    // O esqueleto entra uma vez, já no enquadramento do jogo, com as inversas vindas do
    // repouso: é o que faz a pose dos braços aparecer em vez de se anular.
    const { skin } = glb.addSkin(THREE, bones, placeMatrix, restBones);
    let triangles = 0;
    for (const part of [...chunks.values()].sort((a, b) => a.key.localeCompare(b.key))) {
      const positions = new Float32Array(part.position.length);
      for (let p = 0; p < part.position.length; p += 3) {
        positions.set(place(vertex.set(part.position[p], part.position[p + 1], part.position[p + 2])), p);
      }
      let geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(part.uv), 2));
      geometry.setAttribute("skinIndex", new THREE.BufferAttribute(Uint16Array.from(part.joint), 4));
      geometry.setAttribute("skinWeight", new THREE.BufferAttribute(Float32Array.from(part.weight), 4));
      geometry = mergeVertices(geometry, 1e-6);
      geometry.computeVertexNormals();
      triangles += geometry.index.count / 3;
      const nome = part.key === "*" ? "body" : part.key;
      const { mesh, node } = glb.addMesh(nome, geometry, materials.get(part.key));
      glb.bindSkin(mesh, node, skin, geometry);
    }
    const extras = {
      team: character.team, height: HEIGHT, joints,
      rightHand: handAt(character.bones.rightHand), leftHand: handAt(character.bones.leftHand),
    };
    const outPath = path.join(outDir, `${character.id}.glb`);
    fs.writeFileSync(outPath, glb.toBuffer(character.id, extras));
    console.log(`${character.id}.glb: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${triangles} triângulos, ${bones.length} ossos em ${chunks.size} malhas, mão direita ${extras.rightHand}`);
    console.log(`  juntas: ${Object.entries(joints).map(([name, osso]) => `${name} ${osso}`).join(", ")}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
