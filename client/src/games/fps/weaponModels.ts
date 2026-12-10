import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsTeam } from "../../../../games/fps/shared/map";
import { FPS_WEAPONS, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { instantiateAk74, loadAk74, setAk74Environment } from "./ak74Model";
import type { FpsAkSkin } from "./fpsSettings";

export type ViewModel = {
  group: THREE.Group;
  onFire: (heavy: boolean) => void;
  setFlash: (on: boolean) => void;
  update: (now: number) => void;
  /** Só a AK tem acabamentos; nas outras armas não faz nada. */
  setSkin: (skin: FpsAkSkin) => void;
};

/**
 * Modelos gerados por scripts/games/fps/assets/build-weapons.mjs: em metros, cano para -Z,
 * origem no eixo do cano à altura do punho, boca do cano em scene.extras.muzzle.
 */
const MODEL_URL: Partial<Record<FpsWeaponId, string>> = {
  m4a1: "/models/fps/m4.glb",
  awp: "/models/fps/cheytac.glb",
  shotgun: "/models/fps/remington.glb",
};
const HANDS_URL = "/models/fps/hands.glb";

/** Posição da arma na mão direita, em espaço de câmera. */
const ANCHOR = { x: 0.2, y: -0.2, z: -0.5 };

/**
 * `position`: origem da mão no espaço da arma. Ou `at`: ponto da arma por onde passa o canal
 * do punho fechado (o vão entre palma e dedos), e a posição sai dele e da rotação.
 */
/**
 * Onde e como uma mão agarra a arma. Em vez de ângulos de Euler achados por tentativa, três
 * vetores no espaço da arma — e a rotação sai deles, em `handTransform`. É o que permite
 * acertar o encaixe medindo o modelo da mão em vez de adivinhar olhando a tela.
 */
type Grip = {
  /** Ponto da arma por onde passa o canal do punho fechado (o vão entre palma e dedos). */
  at: [number, number, number];
  /** Eixo do que a mão abraça — o cabo, o guarda-mão —, do lado do polegar para o do dedinho. */
  along: [number, number, number];
  /**
   * Para onde a palma olha. É o que decide de que lado da arma a mão fica: a mão de apoio
   * tem a palma para cima, com o dorso por baixo, e a arma deitada nela.
   */
  palm: [number, number, number];
};
type ViewSetup = {
  /** Deslocamento da arma em relação à âncora (o punho fica perto dela). */
  offset: [number, number, number];
  yaw: number;
  /** Mão direita no punho e esquerda no guarda-mão, no espaço da arma. */
  right: Grip;
  left?: Grip;
};

// O cabo de pistola é um poste inclinado para trás: o polegar fica em cima, então o canal
// desce por ele. A mão pega o cabo pelo lado direito, com a palma olhando para dentro e um
// pouco para trás — é essa inclinação que faz o antebraço sair por trás, do lado do ombro.
const gripAt = (y: number, z: number, lean = 0.3): Grip => ({ at: [0, y, z], along: [0, -1, lean], palm: [-0.9, -0.1, 0.35] });
// Mão de apoio: a arma fica deitada na palma virada para cima, com o dorso da mão por baixo.
// O polegar aponta para a boca do cano (-Z), logo o canal corre para trás (+Z).
const foregripAt = (y: number, z: number): Grip => ({ at: [0, y, z], along: [0, 0, 1], palm: [0.12, 1, 0] });
// Cada ponto é o MEIO da peça que a mão abraça, lido fatiando o GLB e conferido desenhando
// a arma em faixas de 5 cm com os dois pontos marcados. Pegar o meio é o que faltava: a mão
// estava na borda de cima do cabo e do guarda-mão, e por isso parecia pendurada neles.
const VIEW: Record<FpsWeaponId, ViewSetup> = {
  // AK: cabo em z 0,00..0,05 descendo até y -0,13; o guarda-mão de madeira vai de z -0,40
  // (onde começa o bloco de gás) a -0,26, e a mão fica no meio dele.
  ak47: { offset: [-0.02, 0.02, 0.1], yaw: 0.05, right: gripAt(-0.075, 0.02), left: foregripAt(0.019, -0.33) },
  // M4: guarda-mão é um tubo parelho de 5,5 cm em torno de y 0, de z -0,42 a -0,22.
  m4a1: { offset: [-0.02, 0.02, 0.08], yaw: 0.05, right: gripAt(-0.095, 0.02), left: foregripAt(0, -0.33) },
  // AWP: o cabo desce até y -0,185 e o guarda-mão do chassi corre por baixo do cano, em y -0,07.
  awp: { offset: [-0.02, 0.03, 0.12], yaw: 0.05, right: gripAt(-0.11, 0.025), left: foregripAt(-0.07, -0.49) },
  // Escopeta: coronha inglesa, sem cabo de pistola — a direita segura o colo da coronha.
  shotgun: { offset: [-0.02, 0.02, 0.12], yaw: 0.05, right: gripAt(-0.035, -0.03, 0.45), left: foregripAt(-0.022, -0.34) },
  // Karambit: o cabo fica deitado no eixo Z e a mão o abraça como a um cabo de ferramenta.
  knife: { offset: [0, 0.05, 0.12], yaw: 0, right: { at: [0, 0, 0.05], along: [0, 0, 1], palm: [-0.3, 0.95, 0] } },
};

/** Onde o punho da arma fica em relação à mão direita do avatar (ver characterModel). */
const AVATAR_GRIP = { x: 0, y: -0.02, z: -0.06 };

type WeaponAsset = { template: THREE.Object3D; muzzle: THREE.Vector3; materials: THREE.MeshStandardMaterial[] };
const loader = new GLTFLoader();
const assets = new Map<string, Promise<WeaponAsset>>();
let environment: THREE.Texture | undefined;

function applyEnvironment(material: THREE.MeshStandardMaterial): void {
  material.envMap = environment ?? null;
  // Reflexo moderado: com 0,9 o metal das texturas destas armas refletia o ambiente claro e ficava prateado.
  material.envMapIntensity = material.userData.glove ? 0.35 : 0.4;
  material.needsUpdate = true;
}

/** Metal sem reflexo fica preto: as armas recebem um ambiente só delas. */
export function setWeaponEnvironment(texture: THREE.Texture | undefined): void {
  environment = texture;
  setAk74Environment(texture);
  for (const pending of assets.values()) void pending.then((asset) => asset.materials.forEach(applyEnvironment));
}

function loadGlb(url: string): Promise<WeaponAsset> {
  let pending = assets.get(url);
  if (!pending) {
    pending = loader.loadAsync(url).then((gltf) => {
      const materials = new Set<THREE.MeshStandardMaterial>();
      gltf.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.userData.sharedAsset = true;
        if (object.material instanceof THREE.MeshStandardMaterial) materials.add(object.material);
      });
      materials.forEach(applyEnvironment);
      const muzzle = (gltf.scene.userData as { muzzle?: [number, number, number] }).muzzle ?? [0, 0, -0.6];
      return { template: gltf.scene, muzzle: new THREE.Vector3(...muzzle), materials: [...materials] };
    });
    // Uma falha (arquivo ausente, rede) deixa tentar de novo depois.
    pending.catch(() => assets.delete(url));
    assets.set(url, pending);
  }
  return pending;
}

/** Carrega de uma vez tudo o que as armas usam (para o aquecimento da cena). */
export function preloadWeapons(): Promise<unknown> {
  return Promise.all([loadAk74(), loadGlb(HANDS_URL), ...Object.values(MODEL_URL).map((url) => loadGlb(url!))]);
}

/** Cópia da hierarquia; `own` copia os materiais (avatares mudam brilho e transparência por jogador). */
function cloneAsset(asset: WeaponAsset, own: boolean): THREE.Object3D {
  const object = asset.template.clone(true);
  if (own) {
    const copies = new Map<THREE.Material, THREE.Material>();
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const source = child.material as THREE.Material;
      let copy = copies.get(source);
      if (!copy) { copy = source.clone(); copies.set(source, copy); }
      child.material = copy;
    });
  }
  return object;
}

// ---------- karambit: modelo próprio, feito aqui (lâmina curva, cabo e anel) ----------
let karambitParts: { blade: THREE.BufferGeometry; handle: THREE.BufferGeometry; ring: THREE.BufferGeometry } | undefined;
function karambitGeometry() {
  if (karambitParts) return karambitParts;
  // Lâmina em gancho: arco externo e interno, ponta para baixo e para a frente.
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.055, 0.03, 0.105, -0.035);
  shape.quadraticCurveTo(0.112, -0.05, 0.1, -0.052);
  shape.quadraticCurveTo(0.06, -0.005, 0.0, -0.018);
  shape.lineTo(0, 0);
  const blade = new THREE.ExtrudeGeometry(shape, { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 1, curveSegments: 10 });
  blade.translate(0, 0.009, -0.0015);
  const handle = new THREE.BoxGeometry(0.095, 0.022, 0.014);
  handle.translate(-0.05, 0, 0);
  const ring = new THREE.TorusGeometry(0.016, 0.0045, 6, 14);
  ring.translate(-0.112, -0.004, 0);
  karambitParts = { blade, handle, ring };
  return karambitParts;
}
const steel = () => new THREE.MeshStandardMaterial({ color: "#c9cfdc", metalness: 0.92, roughness: 0.22 });
const indigo = () => new THREE.MeshStandardMaterial({ color: "#3b3f8f", metalness: 0.55, roughness: 0.38 });
const grip = () => new THREE.MeshStandardMaterial({ color: "#1c1f24", metalness: 0.1, roughness: 0.8 });

/** Karambit montada apontando para -Z (gume para baixo), origem no cabo. */
function buildKarambit(): THREE.Group {
  const parts = karambitGeometry();
  const group = new THREE.Group();
  const blade = new THREE.Mesh(parts.blade, steel());
  const spine = new THREE.Mesh(parts.blade, indigo()); spine.scale.set(1, 0.35, 1.25); spine.position.y = 0.006;
  const handle = new THREE.Mesh(parts.handle, grip());
  const ring = new THREE.Mesh(parts.ring, steel());
  for (const mesh of [blade, spine, handle, ring]) { mesh.userData.sharedAsset = true; group.add(mesh); }
  // O desenho foi feito no plano XY com a ponta em +X: gira para a ponta ir a -Z.
  group.rotation.y = Math.PI / 2;
  const holder = new THREE.Group(); holder.add(group);
  return holder;
}

/** Luvas táticas escuras: a pele clara estourava com a exposição da cena e o tom mapping. */
const GLOVE = new THREE.Color("#3b3631");
const HAND_SCALE = 0.86;
/**
 * Medidas de hands.glb (a mão direita fechada), tiradas do próprio arquivo:
 *  - o punho fechado é um tubo de ~1,5 cm de raio pelo eixo Y local, passando por FIST_CHANNEL;
 *  - o polegar está na ponta +Y e o dedinho na -Y, logo o canal corre de +Y para -Y (visto
 *    pintando as duas metades da malha e olhando de que lado está o polegar);
 *  - o pulso é a ponta estreita em -Z, centrada em WRIST;
 *  - a palma olha para PALM: dos dois lados perpendiculares ao canal, o liso, com a crista
 *    dos nós, é o dorso, e a palma é o oposto.
 * Com esses fatos a pose de qualquer agarre sai por construção, sem ângulo chutado.
 */
const FIST_CHANNEL = new THREE.Vector3(0.0282, 0, 0.0175);
const WRIST = new THREE.Vector3(-0.0335, -0.02, -0.09);
const PALM = new THREE.Vector3(0.867, 0, -0.498);
/** Raio do pulso na malha, antes da escala: o antebraço nasce com esta grossura. */
const WRIST_RADIUS = 0.033;

/** Base ortonormal com `primary` no eixo Y e `secondary` puxando o X. */
function basis(primary: THREE.Vector3, secondary: THREE.Vector3): THREE.Matrix4 {
  const y = primary.clone().normalize();
  const x = secondary.clone().addScaledVector(y, -secondary.dot(y)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Matrix4().makeBasis(x, y, z);
}
/** Base da mão no seu próprio espaço: o canal no Y, do polegar para o dedinho, e a palma no X. */
const HAND_BASIS = basis(new THREE.Vector3(0, -1, 0), PALM);

/**
 * Rotação que leva o canal do punho para `along` e a palma para `palm`. Na mão esquerda,
 * que é o espelho da direita em X, os alvos são refletidos antes: a reflexão do suporte
 * desfaz a troca e a mão sai com o polegar e a palma do lado certo.
 */
function handTransform(grip: Grip, mirror: boolean): { quaternion: THREE.Quaternion; channel: THREE.Vector3; wrist: THREE.Vector3 } {
  const flip = (v: THREE.Vector3) => (mirror ? v.setX(-v.x) : v);
  const along = flip(new THREE.Vector3(...grip.along));
  const palm = flip(new THREE.Vector3(...grip.palm));
  const rotation = basis(along, palm).multiply(HAND_BASIS.clone().transpose());
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(rotation);
  // Onde o canal e o pulso caem depois de girar, escalar e (na esquerda) espelhar.
  const place = (point: THREE.Vector3) => {
    const moved = point.clone().multiplyScalar(HAND_SCALE).applyQuaternion(quaternion);
    if (mirror) moved.x = -moved.x;
    return moved;
  };
  return { quaternion, channel: place(FIST_CHANNEL), wrist: place(WRIST) };
}

const dressedHands = new WeakSet<WeaponAsset>();
/**
 * A mão agarrando `grip`, mais o pulso e a direção em que o braço sai dele (no espaço da
 * arma). A direção vem da própria malha girada, e não de um número declarado à parte: assim
 * o braço nasce sempre pelo lado certo da mão, seja qual for a pose.
 */
function placeHand(asset: WeaponAsset, grip: Grip, mirror: boolean): { holder: THREE.Object3D; wrist: THREE.Vector3; out: THREE.Vector3 } {
  if (!dressedHands.has(asset)) {
    dressedHands.add(asset);
    for (const material of asset.materials) { material.color.copy(GLOVE); material.roughness = 0.78; material.userData.glove = true; material.envMapIntensity = 0.35; }
  }
  const hand = asset.template.clone(true);
  hand.scale.setScalar(HAND_SCALE);
  const { quaternion, channel, wrist } = handTransform(grip, mirror);
  hand.quaternion.copy(quaternion);
  const holder = new THREE.Group();
  holder.add(hand);
  if (mirror) holder.scale.x = -1; // espelho da direita vira a mão esquerda
  // O canal cai exatamente sobre o ponto agarrado.
  holder.position.set(grip.at[0] - channel.x, grip.at[1] - channel.y, grip.at[2] - channel.z);
  return {
    holder,
    wrist: new THREE.Vector3(...grip.at).add(wrist).sub(channel),
    out: wrist.clone().sub(channel).normalize(),
  };
}

const SLEEVE: Record<FpsTeam, string> = { ct: "#26303f", tr: "#3d3024" };
/**
 * Ombros de quem segura, no espaço do grupo da arma. Saem da medida do corpo em relação ao
 * olho — 19 cm para o lado, 42 cm abaixo e 8 cm atrás — menos o ANCHOR, que é onde o grupo
 * fica. É para esses dois pontos que os braços convergem, e é isso que os prende ao corpo.
 */
const SHOULDER: Record<"right" | "left", [number, number, number]> = {
  right: [0.19 - ANCHOR.x, -0.42 - ANCHOR.y, 0.08 - ANCHOR.z],
  left: [-0.19 - ANCHOR.x, -0.42 - ANCHOR.y, 0.08 - ANCHOR.z],
};

/** Um tubo cônico de `from` a `to`, com as pontas arredondadas pelos discos do cilindro. */
function limb(from: THREE.Vector3, to: THREE.Vector3, fromRadius: number, toRadius: number, material: THREE.Material): THREE.Mesh {
  const direction = to.clone().sub(from);
  const length = direction.length() || 1e-4;
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(toRadius, fromRadius, length, 12, 1, false), material);
  mesh.position.copy(from).addScaledVector(direction, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  mesh.userData.sharedAsset = false;
  return mesh;
}

/**
 * Braço do jogador, do pulso até o ombro. Sem ele a mão parece flutuar: o braço é o que
 * amarra a arma ao corpo de quem está vendo.
 *
 * São dois segmentos, não um cilindro reto: o primeiro sai do pulso na direção em que a mão
 * aponta (medida na malha girada, em `placeHand`), e o segundo dobra dali para o ombro. O
 * vinco entre eles é o cotovelo, e é ele que faz o braço parecer braço e não cano.
 */
function buildArm(wrist: THREE.Vector3, out: THREE.Vector3, side: "right" | "left", team: FpsTeam, toWeaponSpace: THREE.Matrix4): THREE.Object3D {
  const group = new THREE.Group();
  const fabric = new THREE.MeshStandardMaterial({ color: SLEEVE[team], roughness: 0.88, metalness: 0.05 });
  const skin = WRIST_RADIUS * HAND_SCALE;
  const shoulder = new THREE.Vector3(...SHOULDER[side]).applyMatrix4(toWeaponSpace);
  // O cotovelo fica a um antebraço do pulso, puxado para o ombro: braço dobrado, como o de
  // quem traz a arma junto ao corpo.
  const forearm = Math.min(0.3, wrist.distanceTo(shoulder) * 0.62);
  const elbow = wrist.clone().addScaledVector(out, forearm).lerp(shoulder, 0.22);
  group.add(
    limb(wrist, elbow, skin * 1.05, skin * 1.35, fabric),
    limb(elbow, shoulder, skin * 1.35, skin * 1.7, fabric),
    // Punho da luva, um pouco mais largo que o pulso, para cobrir a emenda com a mão.
    limb(wrist.clone().addScaledVector(out, -0.012), wrist.clone().addScaledVector(out, 0.03), skin * 1.2, skin * 1.2,
      new THREE.MeshStandardMaterial({ color: GLOVE, roughness: 0.8, metalness: 0.05 })),
  );
  return group;
}

/**
 * Quando a mecânica da arma acontece depois do tiro, em milissegundos: o atraso até começar
 * e quanto dura. A cena usa os mesmos números para tocar o som junto com o movimento.
 */
export const ACTION_TIMING: Record<"bolt" | "pump", { delay: number; duration: number }> = {
  bolt: { delay: 170, duration: 430 },
  pump: { delay: 150, duration: 450 },
};

/** Onde uma das mãos ficou, no espaço da arma, depois de resolvida a pose. */
export type GripPlacement = {
  /** O ponto da arma que o punho abraça. */
  at: THREE.Vector3;
  /** Para onde a palma olha de verdade, já com o espelhamento da mão esquerda. */
  palm: THREE.Vector3;
  /** Onde o pulso caiu e por onde o braço sai dele. */
  wrist: THREE.Vector3;
  out: THREE.Vector3;
  /** A pose da malha: gire por `quaternion`, espelhe em X se `mirror`, some `offset`. */
  quaternion: THREE.Quaternion;
  offset: THREE.Vector3;
  mirror: boolean;
};

/**
 * Resolve a pose das mãos sem montar nada na tela. É o que permite conferir o encaixe por
 * número — em teste ou desenhando fora do jogo — em vez de só no olho, que foi como os
 * erros de altura e de lado da palma passaram despercebidos antes.
 */
export function gripPlacement(id: FpsWeaponId): { right: GripPlacement; left?: GripPlacement } {
  const setup = VIEW[id] ?? VIEW.ak47;
  const resolve = (grip: Grip, mirror: boolean): GripPlacement => {
    const { quaternion, channel, wrist } = handTransform(grip, mirror);
    const palm = PALM.clone().applyQuaternion(quaternion);
    if (mirror) palm.x = -palm.x;
    return {
      at: new THREE.Vector3(...grip.at),
      palm: palm.normalize(),
      wrist: new THREE.Vector3(...grip.at).add(wrist).sub(channel),
      out: wrist.clone().sub(channel).normalize(),
      quaternion,
      offset: new THREE.Vector3(...grip.at).sub(channel),
      mirror,
    };
  };
  return { right: resolve(setup.right, false), left: setup.left && resolve(setup.left, true) };
}

export function buildViewModel(id: FpsWeaponId, skin: FpsAkSkin = "classica", team: FpsTeam = "ct"): ViewModel {
  const setup = VIEW[id] ?? VIEW.ak47;
  const group = new THREE.Group();
  group.position.set(ANCHOR.x, ANCHOR.y, ANCHOR.z);
  const weapon = new THREE.Group();
  weapon.position.set(...setup.offset);
  weapon.rotation.y = setup.yaw;
  group.add(weapon);

  let flash: THREE.Mesh | undefined;
  if (id !== "knife") {
    flash = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffd36b" }));
    flash.visible = false; weapon.add(flash);
  }

  let wantedSkin = skin;
  let applySkin: ((skin: FpsAkSkin) => void) | undefined;
  if (id === "knife") weapon.add(buildKarambit());
  else if (id === "ak47") {
    loadAk74().then((asset) => {
      const ak = instantiateAk74(asset, wantedSkin);
      weapon.add(ak.object);
      flash?.position.copy(ak.muzzle);
      applySkin = ak.setSkin;
    }).catch((error) => console.warn("Modelo da AK indisponível.", error));
  } else {
    loadGlb(MODEL_URL[id]!).then((asset) => {
      weapon.add(cloneAsset(asset, false));
      flash?.position.copy(asset.muzzle);
    }).catch((error) => console.warn(`Modelo da arma ${id} indisponível.`, error));
  }

  // As duas mãos seguram a arma — direita no punho, esquerda no guarda-mão — e de cada pulso
  // sai o braço até o ombro. Mãos e braços são filhos da arma, para acompanharem o coice e a
  // engatilhada juntos; por isso o ombro, que é do corpo, é convertido para o espaço dela.
  weapon.updateMatrix();
  const toWeaponSpace = new THREE.Matrix4().copy(weapon.matrix).invert();
  let leftHand: THREE.Object3D | undefined;
  let leftArm: THREE.Object3D | undefined;
  loadGlb(HANDS_URL).then((hands) => {
    const right = placeHand(hands, setup.right, false);
    weapon.add(right.holder, buildArm(right.wrist, right.out, "right", team, toWeaponSpace));
    if (!setup.left) return;
    const left = placeHand(hands, setup.left, true);
    leftHand = left.holder;
    leftArm = buildArm(left.wrist, left.out, "left", team, toWeaponSpace);
    weapon.add(leftHand, leftArm);
  }).catch((error) => console.warn("Modelo das mãos indisponível.", error));

  let swingUntil = 0;
  let swingHeavy = false;
  let actionAt = 0;
  const action = FPS_WEAPONS[id].action;
  const baseRotation = group.rotation.clone();
  const weaponZ = weapon.position.z;
  const slide = new THREE.Vector3();

  return {
    group,
    onFire(heavy: boolean) {
      if (id === "knife") { swingUntil = performance.now() + (heavy ? 420 : 220); swingHeavy = heavy; return; }
      if (action) actionAt = performance.now();
    },
    setFlash(on: boolean) { if (flash) flash.visible = on; },
    setSkin(next: FpsAkSkin) { wantedSkin = next; applySkin?.(next); },
    update(now: number) {
      if (id === "knife") {
        const remaining = swingUntil - now;
        if (remaining <= 0) { group.rotation.copy(baseRotation); group.position.x = ANCHOR.x; return; }
        const total = swingHeavy ? 420 : 220;
        const phase = Math.sin((1 - remaining / total) * Math.PI);
        group.rotation.z = baseRotation.z - phase * (swingHeavy ? 1.3 : 0.8);
        group.rotation.y = baseRotation.y + phase * 0.5;
        group.position.x = ANCHOR.x - phase * 0.12;
        return;
      }
      if (!action || !actionAt) return;
      // Ciclo da mecânica: vai e volta (triângulo), do repuxe ao fecho.
      const timing = ACTION_TIMING[action];
      const elapsed = now - actionAt - timing.delay;
      if (elapsed > timing.duration) {
        actionAt = 0;
        weapon.position.z = weaponZ; weapon.rotation.x = 0; weapon.rotation.z = 0;
        if (leftHand && leftArm) { leftHand.position.sub(slide); leftArm.position.sub(slide); slide.set(0, 0, 0); }
        return;
      }
      if (elapsed < 0) return;
      const stroke = 1 - Math.abs(elapsed / timing.duration * 2 - 1);
      if (action === "pump" && leftHand && leftArm) {
        // A mão de apoio puxa a bomba para trás e devolve: é a engatilhada que se vê.
        const next = new THREE.Vector3(0, -0.012 * stroke, 0.085 * stroke);
        leftHand.position.add(next).sub(slide); leftArm.position.add(next).sub(slide);
        slide.copy(next);
        weapon.rotation.x = -0.05 * stroke;
      } else if (action === "bolt") {
        // O atirador tomba o rifle para o lado para trabalhar o ferrolho.
        weapon.rotation.z = 0.26 * stroke;
        weapon.rotation.x = -0.07 * stroke;
        weapon.position.z = weaponZ + 0.035 * stroke;
      }
    },
  };
}

/**
 * Arma na mão dos outros jogadores: o mesmo modelo da primeira pessoa (sem as mãos, que já
 * são do soldado), com materiais próprios. A origem do grupo fica na mão direita do avatar.
 * A boca do cano ganha um clarão escondido, que a cena acende no tiro e usa como ponto de
 * partida do traçado: é como se vê que o inimigo está atirando.
 */
export type AvatarWeapon = THREE.Group & { userData: { flash?: THREE.Mesh } };
export function buildAvatarWeapon(id: FpsWeaponId, onModelSwap?: () => void): AvatarWeapon {
  const group = new THREE.Group() as AvatarWeapon;
  const holder = new THREE.Group();
  holder.position.set(AVATAR_GRIP.x, AVATAR_GRIP.y, AVATAR_GRIP.z);
  holder.rotation.x = -0.08; // cano levemente abaixado, como quem anda com a arma pronta
  group.add(holder);
  if (id === "knife") {
    const knife = buildKarambit();
    knife.traverse((child) => { if (child instanceof THREE.Mesh) child.material = (child.material as THREE.Material).clone(); });
    holder.add(knife);
    return group;
  }
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffd36b" }));
  flash.visible = false; holder.add(flash);
  group.userData.flash = flash;
  const done = (object: THREE.Object3D, muzzle: THREE.Vector3) => { holder.add(object); flash.position.copy(muzzle); onModelSwap?.(); };
  if (id === "ak47") loadAk74().then((asset) => { const ak = instantiateAk74(asset, "classica", true); done(ak.object, ak.muzzle); }).catch(() => { /* sem arma visível */ });
  else loadGlb(MODEL_URL[id]!).then((asset) => done(cloneAsset(asset, true), asset.muzzle)).catch(() => { /* sem arma visível */ });
  return group;
}
