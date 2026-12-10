import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsTeam } from "../../../../games/fps/shared/map";
import { instantiateArms, loadArms, type ArmRig, type ArmSide, type HandTarget } from "./armModel";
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

/** A mão fechada que segura o cabo, sem braço: gerada por build-hands.mjs. */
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
  /** Quanto a arma levanta a ponta e gira sobre o próprio eixo (a faca fica em pé na tela). */
  pitch?: number;
  roll?: number;
  /** A mão direita é o braço inteiro, com manga, em vez do punho avulso. */
  fullArm?: boolean;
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
  // Karambit: o cabo fica no eixo Z e a mão o abraça por baixo e pela direita. É o braço
  // inteiro que segura: aqui a mão fica no meio da tela, e o punho avulso, sem antebraço,
  // parecia uma mão gigante solta no ar.
  knife: {
    offset: [-0.035, 0.06, -0.02], yaw: 0.34, pitch: 0.5, roll: -0.25, fullArm: true,
    right: { at: [0, 0, 0.055], along: [0, 0, 1], palm: [-0.75, 0.66, 0] },
  },
};

/** Onde o punho da arma fica em relação à mão direita do avatar (ver characterModel). */
const AVATAR_GRIP = { x: -0.025, y: -0.03, z: -0.07 };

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
  return Promise.all([loadAk74(), loadArms(), loadGlb(HANDS_URL), ...Object.values(MODEL_URL).map((url) => loadGlb(url!))]);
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
let karambitParts: Record<"blade" | "edge" | "handle" | "guard" | "ring" | "rivet", THREE.BufferGeometry> | undefined;
function karambitGeometry() {
  if (karambitParts) return karambitParts;
  const extrude = (shape: THREE.Shape, depth: number, bevel: number) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 18 });
    geometry.translate(0, 0, -depth / 2);
    return geometry;
  };
  // Desenhada no plano XY, com a ponta em +X: 17 cm de lâmina em gancho, descendo na ponta.
  const blade = new THREE.Shape();
  blade.moveTo(0, 0.019);
  blade.bezierCurveTo(0.075, 0.043, 0.148, 0.018, 0.17, -0.062);
  blade.bezierCurveTo(0.128, -0.018, 0.07, -0.006, 0, -0.016);
  blade.closePath();
  // Fio polido: a faixa de baixo da lâmina, um pouco mais grossa para aparecer por cima dela.
  const edge = new THREE.Shape();
  edge.moveTo(0.004, -0.015);
  edge.bezierCurveTo(0.07, -0.006, 0.128, -0.018, 0.169, -0.06);
  edge.bezierCurveTo(0.133, -0.006, 0.072, 0.008, 0.004, -0.003);
  edge.closePath();
  // Cabo anatômico de 12 cm: é o que enche o punho fechado.
  const handle = new THREE.Shape();
  handle.moveTo(-0.004, 0.015);
  handle.bezierCurveTo(-0.04, 0.019, -0.085, 0.015, -0.118, 0.008);
  handle.lineTo(-0.118, -0.017);
  handle.bezierCurveTo(-0.095, -0.009, -0.078, -0.019, -0.058, -0.012);
  handle.bezierCurveTo(-0.04, -0.019, -0.022, -0.01, -0.004, -0.015);
  handle.closePath();
  const guard = new THREE.BoxGeometry(0.01, 0.046, 0.022);
  const ring = new THREE.TorusGeometry(0.02, 0.0062, 10, 24);
  ring.translate(-0.14, -0.006, 0);
  const rivet = new THREE.CylinderGeometry(0.0045, 0.0045, 0.025, 10);
  rivet.rotateX(Math.PI / 2);
  karambitParts = { blade: extrude(blade, 0.004, 0.0016), edge: extrude(edge, 0.0062, 0.0007), handle: extrude(handle, 0.014, 0.0045), guard, ring, rivet };
  return karambitParts;
}
const steel = () => new THREE.MeshStandardMaterial({ color: "#e8edf5", metalness: 0.9, roughness: 0.2 });
const bluedSteel = () => new THREE.MeshStandardMaterial({ color: "#59617a", metalness: 0.85, roughness: 0.34 });
const grip = () => new THREE.MeshStandardMaterial({ color: "#1c1f24", metalness: 0.1, roughness: 0.75 });

/** Karambit montada apontando para -Z (gume para baixo), origem no começo do cabo. */
function buildKarambit(): THREE.Group {
  const parts = karambitGeometry();
  const group = new THREE.Group();
  const dark = bluedSteel(), bright = steel(), rubber = grip();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.x = x;
    mesh.userData.sharedAsset = true;
    if (environment) applyEnvironment(material as THREE.MeshStandardMaterial);
    group.add(mesh);
  };
  add(parts.blade, dark);
  add(parts.edge, bright);
  add(parts.handle, rubber);
  add(parts.guard, dark);
  add(parts.ring, dark);
  for (const x of [-0.03, -0.092]) add(parts.rivet, bright, x);
  // O desenho foi feito no plano XY com a ponta em +X: gira para a ponta ir a -Z.
  group.rotation.y = Math.PI / 2;
  const holder = new THREE.Group(); holder.add(group);
  return holder;
}

/** Base ortonormal com `primary` no eixo Y e `secondary` puxando o X. */
function basis(primary: THREE.Vector3, secondary: THREE.Vector3): THREE.Matrix4 {
  const y = primary.clone().normalize();
  const x = secondary.clone().addScaledVector(y, -secondary.dot(y)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Matrix4().makeBasis(x, y, z);
}

/**
 * Onde o peito de quem segura fica, dentro do grupo da arma. O braço do modelo tem 59 cm do
 * ombro à mão, e num jogo em primeira pessoa a arma é desenhada mais à frente do que o corpo
 * alcançaria: com o ombro na altura anatômica dariam 63 cm até o cabo e a mão não chegaria.
 * Por isso o ombro entra logo abaixo da câmera — como em qualquer FPS, o que vale é o que
 * aparece na tela, e o braço sai de quadro antes de chegar ao corpo.
 */
const CHEST = new THREE.Vector3(-ANCHOR.x, -0.42 - ANCHOR.y, -0.05 - ANCHOR.z);
/**
 * Tamanho do braço na tela. Fica no natural: quem resolve o alcance é o ombro, que se
 * adianta sozinho até a mão chegar ao guarda-mão.
 */
const ARM_SCALE = 1;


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
/** Base da mão no seu próprio espaço: o canal no Y, do polegar para o dedinho, e a palma no X. */
const HAND_BASIS = basis(new THREE.Vector3(0, -1, 0), PALM);

/** Rotação que leva o canal do punho para `along` e a palma para `palm`. */
function handTransform(grip: Grip): { quaternion: THREE.Quaternion; channel: THREE.Vector3 } {
  const along = new THREE.Vector3(...grip.along);
  const palm = new THREE.Vector3(...grip.palm);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(
    basis(along, palm).multiply(HAND_BASIS.clone().transpose()));
  return { quaternion, channel: FIST_CHANNEL.clone().multiplyScalar(HAND_SCALE).applyQuaternion(quaternion) };
}

const dressedHands = new WeakSet<WeaponAsset>();
/** A mão fechada agarrando `grip`, com o canal do punho exatamente sobre o ponto agarrado. */
function placeHand(asset: WeaponAsset, grip: Grip): THREE.Object3D {
  if (!dressedHands.has(asset)) {
    dressedHands.add(asset);
    for (const material of asset.materials) { material.color.copy(GLOVE); material.roughness = 0.78; material.userData.glove = true; material.envMapIntensity = 0.35; }
  }
  const hand = asset.template.clone(true);
  hand.scale.setScalar(HAND_SCALE);
  const { quaternion, channel } = handTransform(grip);
  hand.quaternion.copy(quaternion);
  hand.position.set(grip.at[0] - channel.x, grip.at[1] - channel.y, grip.at[2] - channel.z);
  return hand;
}

/** O agarre de um lado, no espaço da arma, do jeito que `ArmRig.place` espera. */
function handTarget(grip: Grip, mirror: boolean): HandTarget {
  const flip = (v: THREE.Vector3) => (mirror ? v.setX(-v.x) : v);
  return {
    at: new THREE.Vector3(...grip.at),
    along: flip(new THREE.Vector3(...grip.along)).normalize(),
    palm: flip(new THREE.Vector3(...grip.palm)).normalize(),
  };
}

/**
 * Quando a mecânica da arma acontece depois do tiro, em milissegundos: o atraso até começar
 * e quanto dura. A cena usa os mesmos números para tocar o som junto com o movimento.
 */
export const ACTION_TIMING: Record<"bolt" | "pump", { delay: number; duration: number }> = {
  bolt: { delay: 170, duration: 430 },
  pump: { delay: 150, duration: 450 },
};

/** O agarre resolvido de cada mão, para conferir por número em vez de só no olho. */
export type GripPlacement = {
  /** O ponto da arma que o punho abraça. */
  at: THREE.Vector3;
  /** Para onde a palma olha de verdade, já com o espelhamento da mão esquerda. */
  palm: THREE.Vector3;
  /** O eixo do que a mão abraça, do polegar para o dedinho. */
  along: THREE.Vector3;
};

/** Onde a malha da mão fechada entra, no espaço da arma. */
export type FistPlacement = { quaternion: THREE.Quaternion; position: THREE.Vector3; scale: number };

/**
 * Resolve o agarre das duas mãos sem montar nada na tela. É o que permite conferir o encaixe
 * por número — em teste ou desenhando fora do jogo — em vez de só no olho, que foi como os
 * erros de altura e de lado da palma passaram despercebidos antes.
 */
export function gripPlacement(id: FpsWeaponId): { right: GripPlacement; left?: GripPlacement; fist: FistPlacement } {
  const setup = VIEW[id] ?? VIEW.ak47;
  const resolve = (grip: Grip, mirror: boolean): GripPlacement => {
    const target = handTarget(grip, mirror);
    return { at: target.at, palm: target.palm, along: target.along };
  };
  const { quaternion, channel } = handTransform(setup.right);
  return {
    right: resolve(setup.right, false),
    left: setup.left && resolve(setup.left, true),
    fist: { quaternion, scale: HAND_SCALE, position: new THREE.Vector3(...setup.right.at).sub(channel) },
  };
}

export function buildViewModel(id: FpsWeaponId, skin: FpsAkSkin = "classica", team: FpsTeam = "ct"): ViewModel {
  const setup = VIEW[id] ?? VIEW.ak47;
  const group = new THREE.Group();
  group.position.set(ANCHOR.x, ANCHOR.y, ANCHOR.z);
  const weapon = new THREE.Group();
  weapon.position.set(...setup.offset);
  weapon.rotation.set(setup.pitch ?? 0, setup.yaw, setup.roll ?? 0, "YXZ");
  weapon.updateMatrix();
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

  // As duas mãos seguram a arma, e cada uma de um jeito. A do cabo é a mão fechada avulsa:
  // fica no canto da tela, quase sempre meio fora de quadro, e já encaixava bem. A de apoio
  // é o braço inteiro, com esqueleto — é a que o jogador vê de verdade, segurando por baixo
  // do guarda-mão. Na faca o braço inteiro é o direito. Tudo é filho da arma, para
  // acompanhar o coice e a engatilhada junto; só o ombro é posto onde o corpo estaria.
  if (!setup.fullArm) {
    loadGlb(HANDS_URL).then((hands) => {
      weapon.add(placeHand(hands, setup.right));
    }).catch((error) => console.warn("Modelo da mão indisponível.", error));
  }

  let arms: ArmRig | undefined;
  const side: ArmSide = setup.fullArm ? "right" : "left";
  const armGrip = setup.fullArm ? setup.right : setup.left;
  const armTarget = armGrip && handTarget(armGrip, !setup.fullArm);
  /** Reposiciona a mão de apoio: é o que a bomba da escopeta move. */
  const pulled = { ...armTarget, at: new THREE.Vector3() } as HandTarget;
  const placeHands = (pull?: THREE.Vector3) => {
    if (!arms || !armTarget) return;
    if (!pull) { arms.reach(side, armTarget); return; }
    pulled.at.copy(armTarget.at).add(pull);
    arms.place(side, pulled);
  };
  if (armTarget) {
    loadArms().then((asset) => {
      arms = instantiateArms(asset, team, ARM_SCALE, [side]);
      arms.root.position.copy(CHEST).applyMatrix4(new THREE.Matrix4().copy(weapon.matrix).invert());
      // O corpo não gira junto com a arma inclinada: desfaz o giro dela.
      arms.root.quaternion.copy(weapon.quaternion).invert();
      weapon.add(arms.root);
      placeHands();
    }).catch((error) => console.warn("Modelo do braço indisponível.", error));
  }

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
        if (slide.lengthSq()) { slide.set(0, 0, 0); placeHands(); }
        return;
      }
      if (elapsed < 0) return;
      const stroke = 1 - Math.abs(elapsed / timing.duration * 2 - 1);
      if (action === "pump") {
        // A mão de apoio puxa a bomba para trás e devolve: é a engatilhada que se vê. O braço
        // inteiro acompanha, porque a mão é resolvida de novo a cada quadro do movimento.
        slide.set(0, -0.012 * stroke, 0.085 * stroke);
        placeHands(slide);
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
