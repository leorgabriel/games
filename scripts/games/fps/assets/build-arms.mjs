/**
 * Braços de primeira pessoa, de docs/referencias/humam rig -> client/public/models/fps/arms.glb
 *
 * O pacote traz os dois braços inteiros — ombro, cotovelo, pulso e cinco dedos com quatro
 * juntas cada — com manga e pele em texturas separadas. Aqui os dedos são fechados em punho
 * (isso não muda durante o jogo), o resto do esqueleto é exportado vivo, e o jogo gira ombro
 * e cotovelo para a mão cair no agarre de cada arma.
 *
 * O ponto de agarre não é escolhido no olho: sai dos próprios ossos da mão já fechada — o
 * eixo do canal é a linha dos nós, do indicador ao dedinho, e o lado da palma é decidido
 * olhando para onde as pontas dos dedos se dobraram. Esses três números vão no arquivo, e é
 * com eles que weaponModels.ts encaixa a mão na arma.
 *
 * Uso: node scripts/games/fps/assets/build-arms.mjs
 */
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
const work = fs.mkdtempSync(path.join(os.tmpdir(), "fps-arms-"));

/** O pacote é um .unitypackage (tar) com um diretório por arquivo e o caminho em `pathname`. */
function unpack() {
  const tar = ref("humam rig/Fps+Arms+Pack+[Updated]+FBX/archtemp.tar");
  const wanted = ["Arms/With Sleeve/FpsArmsLow.fbx", "Textures/ArmsTexD.jpg", "Arms/Sleeve Texture/sleeveCamo1.jpg"];
  execFileSync("python", ["-c", `
import os, sys, tarfile
tar, out, wanted = sys.argv[1], sys.argv[2], sys.argv[3:]
with tarfile.open(tar) as t:
    members = {}
    for m in t.getmembers():
        if m.name.endswith("/pathname"):
            members[m.name[:-len("/pathname")]] = t.extractfile(m).read().decode().splitlines()[0]
    for folder, name in members.items():
        for w in wanted:
            if name.endswith(w):
                data = t.extractfile(folder + "/asset")
                if data is None:
                    continue
                dest = os.path.join(out, os.path.basename(w))
                open(dest, "wb").write(data.read())
`, tar, work, ...wanted], { stdio: "inherit" });
  for (const file of ["FpsArmsLow.fbx", "ArmsTexD.jpg", "sleeveCamo1.jpg"]) {
    if (!fs.existsSync(path.join(work, file))) throw new Error(`não saiu do pacote: ${file}`);
  }
  return { fbx: path.join(work, "FpsArmsLow.fbx"), skin: path.join(work, "ArmsTexD.jpg"), sleeve: path.join(work, "sleeveCamo1.jpg") };
}

/** Quanto cada junta do dedo se dobra, da base para a ponta, em graus a partir do eixo da mão. */
const CURL = (process.env.FPS_CURL ?? "62,150,205").split(",").map(Number);
/**
 * O polegar fecha por cima dos dedos. Cada junta, da base para a ponta, em partes de
 * [para a frente da mão, para o lado da palma, para o lado do dedinho].
 */
const THUMB = [[0.7, 0.65, 0.05], [0.7, 0.4, 0.6], [0.25, 0.1, 0.95]];

try {
  const files = unpack();
  const scene = parseFbx(fs.readFileSync(files.fbx));
  scene.updateMatrixWorld(true);
  const bone = (name) => { let found; scene.traverse((o) => { if (!found && o.isBone && o.name === name) found = o; }); if (!found) throw new Error(`osso ausente: ${name}`); return found; };
  const at = (name) => new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld);

  // ---------- gira um osso para apontar numa direção do mundo ----------
  const aim = (name, direction) => {
    const b = bone(name), next = b.children.find((c) => c.isBone);
    if (!next) return;
    b.updateMatrixWorld(true);
    const from = new THREE.Vector3().setFromMatrixPosition(next.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(b.matrixWorld)).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(from, direction.clone().normalize());
    const world = b.getWorldQuaternion(new THREE.Quaternion());
    const parent = b.parent.getWorldQuaternion(new THREE.Quaternion());
    b.quaternion.copy(parent.invert().multiply(turn).multiply(world));
    b.updateMatrixWorld(true);
  };

  // A pose de repouso, guardada antes de fechar a mão: é dela que saem as matrizes inversas,
  // e é por isso que o punho fechado aparece no jogo em vez de ser anulado.
  let repouso;
  { let m; scene.traverse((o) => { if (o.isSkinnedMesh && !m) m = o; });
    repouso = m.skeleton.bones.map((b) => b.matrixWorld.clone()); }

  // ---------- quadro da mão, lido dos ossos em repouso ----------
  const frames = {};
  for (const side of ["Right", "Left"]) {
    const wrist = at(`${side}Hand`);
    const index = at(`${side}HandIndex1`), pinky = at(`${side}HandPinky1`), middle = at(`${side}HandMiddle1`);
    // Canal: a linha dos nós, do indicador ao dedinho. É por aí que passa o cabo da arma.
    const channel = pinky.clone().sub(index).normalize();
    // Eixo da mão: do pulso para os nós, tirando o que já está no canal.
    const forward = middle.clone().sub(wrist).addScaledVector(channel, -middle.clone().sub(wrist).dot(channel)).normalize();
    // Lado da palma: perpendicular aos dois; o sinal vem de para onde a ponta do dedo cai
    // quando ele dobra, que é sempre para dentro da mão.
    const palm = new THREE.Vector3().crossVectors(channel, forward).normalize();
    const tip = at(`${side}HandMiddle4`).sub(at(`${side}HandMiddle1`));
    if (tip.dot(palm) < 0) palm.negate();
    frames[side] = { wrist, channel, forward, palm };

    // ---------- fecha a mão ----------
    const turn = (degrees) => frames[side].forward.clone().applyAxisAngle(
      new THREE.Vector3().crossVectors(frames[side].forward, frames[side].palm).normalize(), (degrees * Math.PI) / 180);
    for (const finger of ["Index", "Middle", "Ring", "Pinky"]) {
      CURL.forEach((degrees, joint) => aim(`${side}Hand${finger}${joint + 1}`, turn(degrees)));
    }
    THUMB.forEach(([ahead, inward, across], joint) => aim(`${side}HandThumb${joint + 1}`,
      forward.clone().multiplyScalar(ahead).addScaledVector(palm, inward).addScaledVector(channel, across).normalize()));
  }
  scene.updateMatrixWorld(true);

  // ---------- enquadramento do jogo: metros, olhando para -Z ----------
  const SCALE = 0.01;
  const toGame = new THREE.Matrix4().makeScale(-SCALE, SCALE, -SCALE);
  const place = (v) => v.clone().applyMatrix4(toGame);

  // ---------- malha ----------
  const glb = createGlb();
  const jobs = [
    { name: "arms_skin", size: 512, albedo: files.skin },
    { name: "arms_sleeve", size: 512, albedo: files.sleeve },
  ];
  fs.writeFileSync(path.join(work, "jobs.json"), JSON.stringify(jobs));
  const texDir = path.join(work, "tex");
  execFileSync("python", [path.join(here, "fps_textures.py"), path.join(work, "jobs.json"), texDir], { stdio: "inherit" });
  const material = Object.fromEntries(jobs.map((job, i) => {
    const texture = glb.addTexture(fs.readFileSync(path.join(texDir, `${job.name}_albedo.jpg`)));
    return [i === 0 ? "skin" : "sleeve", glb.addMaterial({
      name: job.name,
      pbrMetallicRoughness: { baseColorTexture: { index: texture }, metallicFactor: 0, roughnessFactor: 0.88 },
      extras: { clothes: i === 1 },
    })];
  }));

  let mesh, skeleton;
  scene.traverse((object) => { if (object.isSkinnedMesh && !mesh) { mesh = object; skeleton = object.skeleton; } });
  if (!mesh) throw new Error("o arquivo não tem malha com pele");

  // Vértices no espaço do jogo. A pele continua apontando para os mesmos ossos, e as matrizes
  // inversas (em addSkin) desfazem esta mesma transformação — por isso tudo fecha.
  const source = mesh.geometry;
  const position = source.getAttribute("position");
  const baked = new Float32Array(position.count * 3);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(toGame);
    baked.set([vertex.x, vertex.y, vertex.z], i * 3);
  }

  // Um nó por material: a pele e a manga são malhas separadas, com a mesma pele de ossos.
  // O FBX vem sem índice: cada triângulo são três vértices seguidos. mergeVertices junta os
  // repetidos depois, por nó.
  const índice = source.index ?? { getX: (i) => i, count: position.count };
  const groups = source.groups.length ? source.groups : [{ start: 0, count: índice.count, materialIndex: 0 }];
  const nomes = [mesh.material].flat().map((m) => m?.name ?? "");
  const skin = glb.addSkin(THREE, skeleton.bones, toGame, repouso);
  // Lado de cada vértice, pelo osso de maior peso: o jogo mostra os dois braços ou só um, e
  // para esconder um braço ele precisa de nós separados.
  const sourceJoints = source.getAttribute("skinIndex"), sourceWeights = source.getAttribute("skinWeight");
  const sourceUv = source.getAttribute("uv");
  const ladoDoVértice = new Array(position.count).fill("right");
  for (let i = 0; i < position.count; i++) {
    let escolhido = 0, peso = -1;
    for (let c = 0; c < 4; c++) {
      const w = sourceWeights.getComponent(i, c);
      if (w > peso) { peso = w; escolhido = sourceJoints.getComponent(i, c); }
    }
    ladoDoVértice[i] = /^Left/.test(skeleton.bones[escolhido]?.name ?? "") ? "left" : "right";
  }
  let triangles = 0;
  const partes = [];
  for (const group of groups) {
    const nome = nomes[group.materialIndex ?? 0] ?? "";
    const usa = /sleeve|cloth/i.test(nome) ? "sleeve" : "skin";
    for (const lado of ["right", "left"]) {
      // Recorta o grupo mantendo só os vértices que ele usa, para cada nó ir leve.
      const map = new Map();
      const indices = [], pos = [], uv = [], joints = [], weights = [];
      const usar = (v) => {
        let novo = map.get(v);
        if (novo === undefined) {
          novo = map.size;
          map.set(v, novo);
          pos.push(baked[v * 3], baked[v * 3 + 1], baked[v * 3 + 2]);
          uv.push(sourceUv.getX(v), sourceUv.getY(v));
          for (let c = 0; c < 4; c++) { joints.push(sourceJoints.getComponent(v, c)); weights.push(sourceWeights.getComponent(v, c)); }
        }
        indices.push(novo);
      };
      for (let i = group.start; i + 2 < group.start + group.count; i += 3) {
        const tri = [0, 1, 2].map((k) => índice.getX(i + k));
        // O triângulo inteiro vai para o lado da maioria dos seus vértices.
        const votos = tri.map((v) => ladoDoVértice[v]);
        if (votos.filter((l) => l === lado).length < 2) continue;
        for (const v of tri) usar(v);
      }
      if (!indices.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
      geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      triangles += indices.length / 3;
      const nó = glb.addMesh(`arms__${usa}__${lado}`, geometry, material[usa]);
      glb.bindSkin(nó.mesh, nó.node, skin.skin, geometry);
      partes.push(`${usa} ${lado} ${indices.length / 3}`);
    }
  }

  // ---------- vão do punho ----------
  /**
   * O cabo da arma passa entre a palma e os dedos dobrados. Esse vão fica na linha dos nós
   * deslocada para o lado da palma: a carne da palma tem cerca de 2 cm, e é no meio dessa
   * sobra que o cabo encosta. O raio livre é medido na malha já fechada, e serve de conferência
   * — um cabo de arma tem 2 a 4 cm, então menos de 1 cm de raio significaria mão fechada
   * demais para segurar.
   */
  const VÃO = 2.2;
  function vãoDoPunho(side) {
    const f = frames[side];
    const nós = at(`${side}HandIndex1`).add(at(`${side}HandPinky1`)).multiplyScalar(0.5);
    const ponto = nós.clone().addScaledVector(f.palm, VÃO);
    let perto = Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      mesh.applyBoneTransform(i, v);
      v.applyMatrix4(mesh.matrixWorld);
      const d = v.sub(ponto);
      if (Math.abs(d.dot(f.channel)) > 1.5) continue;
      perto = Math.min(perto, d.length());
    }
    return { ponto, raio: perto };
  }

  // ---------- o que o jogo precisa saber, já em metros e no eixo do jogo ----------
  const número = (v) => v.toArray().map((x) => +x.toFixed(4));
  const direção = (v) => { const d = v.clone().applyMatrix4(toGame).sub(new THREE.Vector3().applyMatrix4(toGame)).normalize(); return número(d); };
  const mãos = {};
  for (const side of ["Right", "Left"]) {
    const f = frames[side];
    const vão = vãoDoPunho(side);
    mãos[side.toLowerCase()] = {
      bone: `${side}Hand`,
      channel: número(place(vão.ponto)),
      radius: +(vão.raio * SCALE).toFixed(4),
      along: direção(f.channel),
      palm: direção(f.palm),
      wrist: número(place(f.wrist)),
      shoulder: número(place(at(`${side}Arm`))),
      elbow: número(place(at(`${side}ForeArm_`))),
    };
  }
  const extras = { hands: mãos, bones: { rightHand: "RightHand", leftHand: "LeftHand" } };

  const outPath = path.join(outDir, "arms.glb");
  fs.writeFileSync(outPath, glb.toBuffer("arms", extras));
  console.log(`arms.glb: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB, ${triangles} triângulos, ${skeleton.bones.length} ossos (${partes.join(", ")})`);
  for (const [lado, m] of Object.entries(mãos)) {
    console.log(`  ${lado}: furo em ${m.channel.join("/")} (raio ${(m.radius * 100).toFixed(1)} cm), canal ${m.along.join("/")}, palma ${m.palm.join("/")}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
