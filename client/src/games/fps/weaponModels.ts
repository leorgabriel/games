import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsWeaponId } from "../../../../games/fps/shared/weapons";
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
type Pose = { position?: [number, number, number]; at?: [number, number, number]; rotation: [number, number, number] };
type ViewSetup = {
  /** Deslocamento da arma em relação à âncora (o punho fica perto dela). */
  offset: [number, number, number];
  yaw: number;
  /** Mão direita no punho e esquerda no guarda-mão, no espaço da arma. */
  right: Pose;
  left?: Pose;
};

// A mão esculpida está fechada em torno de um cabo vertical (o canal, FIST_CHANNEL). As poses
// dizem por onde esse canal passa na arma: a direita abraça o punho, com o dorso para fora e o
// cabo inclinado como o da arma; a esquerda é o espelho, com o canal deitado ao longo do cano,
// os dedos por cima do guarda-mão e o pulso para baixo, de onde viria o braço.
/** Mão direita no punho (canal inclinado como o cabo, topo para a frente). */
const gripAt = (y: number, z: number, tilt = -0.35, spin = 2.356): Pose => ({ at: [0, y, z], rotation: [tilt, spin, 0] });
/** Mão esquerda no guarda-mão (canal deitado ao longo do cano, polegar para a frente). */
const foregripAt = (y: number, z: number, spin = Math.PI - 0.4, tilt = Math.PI / 2): Pose => ({ at: [0, y, z], rotation: [tilt, spin, 0] });
const VIEW: Record<FpsWeaponId, ViewSetup> = {
  ak47: { offset: [-0.02, 0.02, 0.1], yaw: 0.05, right: gripAt(-0.072, 0.004), left: foregripAt(-0.006, -0.31) },
  m4a1: { offset: [-0.02, 0.02, 0.08], yaw: 0.05, right: gripAt(-0.075, 0.015), left: foregripAt(-0.008, -0.3) },
  awp: { offset: [-0.02, 0.03, 0.12], yaw: 0.05, right: gripAt(-0.085, 0.01), left: foregripAt(-0.03, -0.42) },
  shotgun: { offset: [-0.02, 0.02, 0.12], yaw: 0.05, right: gripAt(-0.06, 0.01, -0.7), left: foregripAt(-0.03, -0.36) },
  knife: { offset: [0, 0.05, 0.12], yaw: 0, right: { at: [0, 0, 0.05], rotation: [-Math.PI / 2, -Math.PI / 2, 0] } },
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
/** Canal do punho fechado no espaço da mão (eixo Y local), medido em hands.glb. */
const FIST_CHANNEL = new THREE.Vector3(0.0282, 0, 0.0175);
const dressedHands = new WeakSet<WeaponAsset>();
function placeHand(asset: WeaponAsset, pose: Pose, mirror: boolean): THREE.Object3D {
  if (!dressedHands.has(asset)) {
    dressedHands.add(asset);
    for (const material of asset.materials) { material.color.copy(GLOVE); material.roughness = 0.78; material.userData.glove = true; material.envMapIntensity = 0.35; }
  }
  const hand = asset.template.clone(true);
  hand.scale.setScalar(HAND_SCALE);
  const holder = new THREE.Group();
  hand.rotation.set(...pose.rotation);
  holder.add(hand);
  if (mirror) holder.scale.x = -1; // espelho da direita vira a mão esquerda
  if (pose.at) {
    // O canal, girado e escalado como a mão (e espelhado na esquerda), cai sobre `at`.
    const channel = FIST_CHANNEL.clone().multiplyScalar(HAND_SCALE).applyEuler(hand.rotation);
    if (mirror) channel.x = -channel.x;
    holder.position.set(pose.at[0] - channel.x, pose.at[1] - channel.y, pose.at[2] - channel.z);
  } else holder.position.set(...(pose.position ?? [0, 0, 0]));
  return holder;
}

export function buildViewModel(id: FpsWeaponId, skin: FpsAkSkin = "classica"): ViewModel {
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

  // As duas mãos seguram a arma: direita no punho, esquerda no guarda-mão.
  loadGlb(HANDS_URL).then((hands) => {
    weapon.add(placeHand(hands, setup.right, false));
    if (setup.left) weapon.add(placeHand(hands, setup.left, true));
  }).catch((error) => console.warn("Modelo das mãos indisponível.", error));

  let swingUntil = 0;
  let swingHeavy = false;
  const baseRotation = group.rotation.clone();

  return {
    group,
    onFire(heavy: boolean) {
      if (id !== "knife") return;
      swingUntil = performance.now() + (heavy ? 420 : 220);
      swingHeavy = heavy;
    },
    setFlash(on: boolean) { if (flash) flash.visible = on; },
    setSkin(next: FpsAkSkin) { wantedSkin = next; applySkin?.(next); },
    update(now: number) {
      if (id !== "knife") return;
      const remaining = swingUntil - now;
      if (remaining <= 0) { group.rotation.copy(baseRotation); group.position.x = ANCHOR.x; return; }
      const total = swingHeavy ? 420 : 220;
      const phase = Math.sin((1 - remaining / total) * Math.PI);
      group.rotation.z = baseRotation.z - phase * (swingHeavy ? 1.3 : 0.8);
      group.rotation.y = baseRotation.y + phase * 0.5;
      group.position.x = ANCHOR.x - phase * 0.12;
    },
  };
}

/**
 * Arma na mão dos outros jogadores: o mesmo modelo da primeira pessoa (sem as mãos, que já
 * são do soldado), com materiais próprios. A origem do grupo fica na mão direita do avatar.
 */
export function buildAvatarWeapon(id: FpsWeaponId, onModelSwap?: () => void): THREE.Group {
  const group = new THREE.Group();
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
  const done = (object: THREE.Object3D) => { holder.add(object); onModelSwap?.(); };
  if (id === "ak47") loadAk74().then((asset) => done(instantiateAk74(asset, "classica", true).object)).catch(() => { /* sem arma visível */ });
  else loadGlb(MODEL_URL[id]!).then((asset) => done(cloneAsset(asset, true))).catch(() => { /* sem arma visível */ });
  return group;
}
