import * as THREE from "three";
import type { FpsWeaponId } from "../../../../games/fps/shared/weapons";

export type ViewModel = {
  group: THREE.Group;
  onFire: (heavy: boolean) => void;
  setFlash: (on: boolean) => void;
  update: (now: number) => void;
};

/** Posição da arma na mão direita, em espaço de câmera. */
const ANCHOR = { x: 0.3, y: -0.24, z: -0.5 };

const metal = () => new THREE.MeshStandardMaterial({ color: "#39413f", metalness: 0.6, roughness: 0.4 });
const dark = () => new THREE.MeshStandardMaterial({ color: "#1d2422", metalness: 0.3, roughness: 0.7 });
const wood = () => new THREE.MeshStandardMaterial({ color: "#6b4a30", metalness: 0.05, roughness: 0.85 });
const blade = () => new THREE.MeshStandardMaterial({ color: "#c8d0d6", metalness: 0.9, roughness: 0.22 });
const glass = () => new THREE.MeshStandardMaterial({ color: "#14191a", metalness: 0.4, roughness: 0.5 });

type Builder = { group: THREE.Group; box: (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material, rotX?: number) => void; tube: (radius: number, length: number, x: number, y: number, z: number, material: THREE.Material) => void };

function builder(): Builder {
  const group = new THREE.Group();
  return {
    group,
    box(w, h, d, x, y, z, material, rotX = 0) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z); mesh.rotation.x = rotX; group.add(mesh);
    },
    tube(radius, length, x, y, z, material) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 10), material);
      mesh.rotation.x = Math.PI / 2; mesh.position.set(x, y, z); group.add(mesh);
    },
  };
}

/** Silhuetas distintas: a leitura da arma na mão é o que mais vende "armas diferentes". */
function shape(id: FpsWeaponId): { group: THREE.Group; muzzle?: THREE.Vector3 } {
  const b = builder();
  switch (id) {
    case "ak47":
      b.box(0.08, 0.1, 0.62, 0, 0, -0.1, metal());
      b.box(0.07, 0.1, 0.3, 0, -0.01, 0.26, wood());
      b.box(0.075, 0.08, 0.26, 0, 0, -0.34, wood());
      b.tube(0.014, 0.3, 0, 0.01, -0.62, metal());
      b.box(0.065, 0.19, 0.11, 0, -0.14, -0.02, dark(), 0.2);
      b.box(0.06, 0.14, 0.08, 0, -0.11, 0.12, dark(), -0.2);
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.01, -0.78) };
    case "m4a1":
      b.box(0.075, 0.095, 0.58, 0, 0, -0.08, dark());
      b.box(0.05, 0.045, 0.26, 0, 0.08, -0.12, dark());
      b.box(0.07, 0.09, 0.26, 0, -0.005, 0.24, dark());
      b.tube(0.012, 0.34, 0, 0.005, -0.6, metal());
      b.box(0.06, 0.18, 0.1, 0, -0.13, -0.02, dark());
      b.box(0.06, 0.13, 0.08, 0, -0.1, 0.12, dark(), -0.2);
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.005, -0.78) };
    case "mp5":
      b.box(0.08, 0.1, 0.42, 0, 0, -0.04, dark());
      b.tube(0.013, 0.16, 0, 0.01, -0.34, metal());
      b.box(0.055, 0.2, 0.09, 0, -0.14, -0.08, dark());
      b.box(0.05, 0.1, 0.12, 0, -0.09, -0.22, dark());
      b.box(0.06, 0.08, 0.2, 0, 0, 0.22, dark());
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.01, -0.46) };
    case "awp":
      b.box(0.08, 0.11, 0.78, 0, 0, -0.06, dark());
      b.box(0.085, 0.14, 0.32, 0, -0.02, 0.34, wood());
      b.tube(0.016, 0.5, 0, 0.01, -0.72, metal());
      b.tube(0.035, 0.3, 0, 0.13, -0.14, glass());
      b.box(0.03, 0.06, 0.03, 0, 0.09, -0.04, dark());
      b.box(0.03, 0.06, 0.03, 0, 0.09, -0.26, dark());
      b.box(0.05, 0.1, 0.12, 0, -0.1, -0.02, dark());
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.01, -1) };
    case "deagle":
      b.box(0.055, 0.075, 0.3, 0, 0.03, -0.08, metal());
      b.box(0.05, 0.14, 0.08, 0, -0.08, 0.06, dark(), -0.25);
      b.tube(0.012, 0.1, 0, 0.035, -0.26, metal());
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.035, -0.32) };
    case "glock":
      b.box(0.045, 0.06, 0.24, 0, 0.02, -0.05, dark());
      b.box(0.045, 0.13, 0.07, 0, -0.08, 0.05, dark(), -0.3);
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.02, -0.2) };
    case "usp":
      b.box(0.045, 0.065, 0.28, 0, 0.02, -0.07, dark());
      b.box(0.045, 0.13, 0.07, 0, -0.08, 0.05, dark(), -0.3);
      b.tube(0.01, 0.06, 0, 0.025, -0.23, metal());
      return { group: b.group, muzzle: new THREE.Vector3(0, 0.02, -0.26) };
    case "knife":
    default:
      b.box(0.035, 0.042, 0.14, 0, -0.02, 0.06, dark());
      b.box(0.014, 0.055, 0.22, 0, 0.01, -0.1, blade());
      b.box(0.014, 0.03, 0.05, 0, 0.005, -0.23, blade());
      return { group: b.group };
  }
}

export function buildViewModel(id: FpsWeaponId): ViewModel {
  const { group, muzzle } = shape(id);
  group.position.set(ANCHOR.x, ANCHOR.y, ANCHOR.z);

  let flash: THREE.Mesh | undefined;
  if (muzzle) {
    flash = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffd36b" }));
    flash.position.copy(muzzle); flash.visible = false; group.add(flash);
  }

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

/** Versão simplificada para a mão dos outros jogadores: só a silhueta importa a essa distância. */
export function buildAvatarWeapon(id: FpsWeaponId): THREE.Group {
  const group = new THREE.Group();
  const material = id === "knife" ? blade() : dark();
  const sizes: Record<string, [number, number, number]> = {
    ak47: [0.09, 0.09, 0.5], m4a1: [0.09, 0.09, 0.5], mp5: [0.09, 0.09, 0.34],
    awp: [0.09, 0.1, 0.72], deagle: [0.06, 0.09, 0.2], glock: [0.055, 0.085, 0.17],
    usp: [0.055, 0.085, 0.2], knife: [0.02, 0.05, 0.2],
  };
  const [w, h, d] = sizes[id] ?? sizes.ak47;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  body.position.set(0.3, 1.2, -0.18 - d / 2);
  group.add(body);
  if (id === "awp") {
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.22, 8), glass());
    scope.rotation.x = Math.PI / 2; scope.position.set(0.3, 1.29, -0.42); group.add(scope);
  }
  return group;
}
