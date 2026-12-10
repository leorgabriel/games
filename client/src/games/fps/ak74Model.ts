import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsAkSkin } from "./fpsSettings";

/**
 * Modelo real da AK, gerado por scripts/games/fps/assets/build-ak74.mjs.
 * Origem no eixo do ferrolho, à altura do punho; aponta para -Z; em metros.
 * Carregado uma vez e compartilhado: cada instância clona só a hierarquia.
 */
const MODEL_URL = "/models/fps/ak74.glb";

type SkinEntry = { set: "wood" | "polymer"; furniture: THREE.Material; mag: THREE.Material };
type Ak74Asset = { template: THREE.Object3D; muzzle: THREE.Vector3; skins: Record<FpsAkSkin, SkinEntry>; materials: THREE.MeshStandardMaterial[] };

let pending: Promise<Ak74Asset> | undefined;
let environment: THREE.Texture | undefined;

/** Metal sem reflexo fica preto: a cena não tem ambiente, então a arma recebe um só dela. */
export function setAk74Environment(texture: THREE.Texture | undefined): void {
  environment = texture;
  void pending?.then((asset) => asset.materials.forEach((material) => applyEnvironment(material)));
}

function applyEnvironment(material: THREE.MeshStandardMaterial): void {
  material.envMap = environment ?? null;
  material.envMapIntensity = 0.9;
  material.needsUpdate = true;
}

export function loadAk74(): Promise<Ak74Asset> {
  pending ??= new GLTFLoader().loadAsync(MODEL_URL).then(async (gltf) => {
    const extras = gltf.scene.userData as { muzzle: [number, number, number]; skins: Record<FpsAkSkin, { set: "wood" | "polymer"; furniture: number; mag: number }> };
    const materials: THREE.MeshStandardMaterial[] = await gltf.parser.getDependencies("material");
    // O loader clona o material de cada malha para inverter o Y do normal map (sem tangentes no
    // arquivo). Os acabamentos usam os materiais originais, então eles recebem a mesma correção
    // e passam a valer também para as malhas: um único conjunto, sem relevo invertido na troca.
    const byName = new Map(materials.map((material) => [material.name, material]));
    for (const material of materials) { material.normalScale.y *= -1; applyEnvironment(material); }
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.material = byName.get((object.material as THREE.Material).name) ?? object.material;
      object.userData.sharedAsset = true;
    });
    const skins = Object.fromEntries(Object.entries(extras.skins).map(([id, skin]) => [id, { set: skin.set, furniture: materials[skin.furniture], mag: materials[skin.mag] }])) as unknown as Record<FpsAkSkin, SkinEntry>;
    return { template: gltf.scene, muzzle: new THREE.Vector3(...extras.muzzle), skins, materials };
  });
  // Uma falha (arquivo ausente, rede) deixa tentar de novo na próxima arma criada.
  pending.catch(() => { pending = undefined; });
  return pending;
}

export type Ak74Instance = { object: THREE.Object3D; muzzle: THREE.Vector3; setSkin: (skin: FpsAkSkin) => void };

/**
 * `ownMaterials` copia os materiais (texturas continuam compartilhadas): necessário nos
 * avatares, cujo brilho de proteção e transparência são ajustados por jogador.
 */
export function instantiateAk74(asset: Ak74Asset, skin: FpsAkSkin, ownMaterials = false): Ak74Instance {
  const object = asset.template.clone(true);
  const own = new Map<THREE.Material, THREE.Material>();
  const material = (source: THREE.Material) => {
    if (!ownMaterials) return source;
    let copy = own.get(source);
    if (!copy) { copy = source.clone(); own.set(source, copy); }
    return copy;
  };
  const pieces = new Map<string, THREE.Mesh>();
  object.traverse((child) => { if (child instanceof THREE.Mesh) { pieces.set(child.name, child); child.material = material(child.material as THREE.Material); } });

  let current: FpsAkSkin | undefined;
  const setSkin = (next: FpsAkSkin) => {
    if (next === current) return;
    const chosen = asset.skins[next] ?? asset.skins.classica;
    current = next;
    for (const [name, mesh] of pieces) {
      const [set, piece] = name.split("_");
      if (!piece) continue; // corpo e trilho valem para todos os acabamentos
      mesh.visible = set === chosen.set;
      if (mesh.visible) mesh.material = material(piece === "mag" ? chosen.mag : chosen.furniture);
    }
  };
  setSkin(skin);
  return { object, muzzle: asset.muzzle.clone(), setSkin };
}
