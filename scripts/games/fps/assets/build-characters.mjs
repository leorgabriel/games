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

// Pose de quem segura o fuzil na altura do peito, igual para os dois times. Em vez de
// direções para cada osso — que davam um resultado diferente em cada esqueleto —, cada mão
// tem o lugar onde o pulso fica (metros, no espaço do jogo: olhando para -Z, direita em +X),
// para onde apontam os dedos e para onde olha a palma. Ombro e cotovelo saem do triângulo.
// A direita fica no cabo e a esquerda por baixo do guarda-mão (ver AVATAR_GRIP no jogo).
const POSE = {
  right: { wrist: [0.09, 1.33, -0.04], fingers: [-0.15, -0.1, -1], palm: [-1, 0, 0], elbow: [0.6, -1, 0.35], curl: [62, 80, 60] },
  left: { wrist: [-0.005, 1.285, -0.315], fingers: [0.6, 0.05, -0.8], palm: [0, 1, 0], elbow: [-0.6, -1, 0.1], curl: [58, 75, 50] },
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
    finger: (side, name, joint) => `CC_Base_${side[0].toUpperCase()}_${name === "Middle" ? "Mid" : name}${joint}`,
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
    finger: (side, name, joint) => `mixamorig${side === "right" ? "Right" : "Left"}Hand${name}${joint}`,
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

    const at = (name) => new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld);
    /** Gira o osso em torno da própria origem, com o giro medido no mundo. */
    const rotateWorld = (name, turn) => {
      const b = bone(name);
      const world = b.getWorldQuaternion(new THREE.Quaternion());
      const parent = b.parent.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.copy(parent.invert().multiply(turn).multiply(world));
      b.updateMatrixWorld(true);
    };
    /** Gira `name` para que o osso `next` caia na direção do ponto `goal`. */
    const aim = (name, next, goal) => {
      const origin = at(name);
      rotateWorld(name, new THREE.Quaternion().setFromUnitVectors(at(next).sub(origin).normalize(), goal.clone().sub(origin).normalize()));
    };
    /** Base ortonormal com `primary` no eixo Y e `secondary` puxando o X. */
    const basis = (primary, secondary) => {
      const y = primary.clone().normalize();
      const x = secondary.clone().addScaledVector(y, -secondary.dot(y)).normalize();
      return new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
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

    // ---------- pose ----------
    // A caixa em repouso diz quanto vale um metro neste arquivo.
    const restBox = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const baked of restVertices.values()) for (let i = 0; i < baked.length; i += 3) restBox.expandByPoint(point.set(baked[i], baked[i + 1], baked[i + 2]));
    const unit = (restBox.max.y - restBox.min.y) / HEIGHT;
    const middle = restBox.getCenter(new THREE.Vector3());
    // O arquivo olha para +Z e o jogo para -Z.
    const direction = ([x, y, z]) => new THREE.Vector3(-x, y, -z).normalize();
    const position = ([x, y, z]) => new THREE.Vector3(middle.x - x * unit, restBox.min.y + y * unit, middle.z - z * unit);

    for (const side of ["right", "left"]) {
      const pose = POSE[side];
      const upper = character.bones[`${side}Upper`], fore = character.bones[`${side}Fore`], hand = character.bones[`${side}Hand`];
      const finger = (name, joint) => character.finger(side, name, joint);
      // Eixos da mão em repouso (pose T, palma para baixo), guardados no espaço do osso.
      const wrist = at(hand);
      const ahead = at(finger("Middle", 1)).sub(wrist).normalize();
      const knuckles = at(finger("Pinky", 1)).sub(at(finger("Index", 1))).normalize();
      const palm = new THREE.Vector3().crossVectors(knuckles, ahead).normalize();
      if (palm.y > 0) palm.negate();
      const fromWorld = bone(hand).getWorldQuaternion(new THREE.Quaternion()).invert();
      const localAhead = ahead.clone().applyQuaternion(fromWorld), localPalm = palm.clone().applyQuaternion(fromWorld);

      // Triângulo ombro-cotovelo-pulso.
      const shoulder = at(upper);
      const a = shoulder.distanceTo(at(fore)), b = at(fore).distanceTo(at(hand));
      const goal = position(pose.wrist);
      const axis = goal.clone().sub(shoulder);
      const distance = Math.min(axis.length(), a + b);
      if (axis.length() > a + b) console.warn(`  ${character.id}: mão ${side} fica ${((axis.length() - a - b) / unit * 100).toFixed(1)} cm aquém`);
      axis.normalize();
      const along = (distance * distance + a * a - b * b) / (2 * distance);
      const pole = direction(pose.elbow);
      pole.addScaledVector(axis, -pole.dot(axis)).normalize();
      const elbow = shoulder.clone().addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
      aim(upper, fore, elbow);
      aim(fore, hand, goal);

      // A mão vira para o agarre.
      const turned = bone(hand).getWorldQuaternion(new THREE.Quaternion());
      const wanted = basis(direction(pose.fingers), direction(pose.palm));
      const current = basis(localAhead.clone().applyQuaternion(turned), localPalm.clone().applyQuaternion(turned));
      rotateWorld(hand, new THREE.Quaternion().setFromRotationMatrix(wanted.multiply(current.transpose())));

      // Dedos fechados em volta da arma: cada junta dobra um tanto na direção da palma.
      const now = bone(hand).getWorldQuaternion(new THREE.Quaternion());
      const hinge = new THREE.Vector3().crossVectors(localAhead.clone().applyQuaternion(now), localPalm.clone().applyQuaternion(now)).normalize();
      const bend = (name, degrees) => rotateWorld(name, new THREE.Quaternion().setFromAxisAngle(hinge, THREE.MathUtils.degToRad(degrees)));
      for (const name of ["Index", "Middle", "Ring", "Pinky"]) {
        // Da ponta para a base: o eixo foi medido com a mão aberta e vale para todas.
        for (let joint = 3; joint >= 1; joint--) bend(finger(name, joint), pose.curl[joint - 1]);
      }
      bend(finger("Thumb", 2), 35);
      bend(finger("Thumb", 3), 40);
    }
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
