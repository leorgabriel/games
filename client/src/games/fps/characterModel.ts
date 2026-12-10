import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsTeam } from "../../../../games/fps/shared/map";

/**
 * Soldados dos dois times, gerados por scripts/games/fps/assets/build-characters.mjs:
 * pés na origem, 1,83 m, olhando para -Z, braços já na pose de segurar a arma.
 * A posição da mão direita vem em scene.extras.rightHand. Cada time tem o seu modelo.
 */
const MODEL_URL: Record<FpsTeam, string> = { ct: "/models/fps/ct.glb", tr: "/models/fps/tr.glb" };
/** Azul do CT e laranja do TR, usados no uniforme, no nome e no placar. */
export const TEAM_COLOR: Record<FpsTeam, string> = { ct: "#4b8ff0", tr: "#f08a2c" };
export const TEAM_NAME: Record<FpsTeam, string> = { ct: "Contraterroristas", tr: "Terroristas" };

export type CharacterAsset = { template: THREE.Object3D; rightHand: THREE.Vector3 };
const pending = new Map<FpsTeam, Promise<CharacterAsset>>();

export function loadCharacter(team: FpsTeam): Promise<CharacterAsset> {
  let promise = pending.get(team);
  if (!promise) {
    promise = new GLTFLoader().loadAsync(MODEL_URL[team]).then((gltf) => {
      const extras = gltf.scene.userData as { rightHand?: [number, number, number] };
      gltf.scene.traverse((object) => { if (object instanceof THREE.Mesh) object.userData.sharedAsset = true; });
      return { template: gltf.scene, rightHand: new THREE.Vector3(...(extras.rightHand ?? [0.15, 1.25, -0.1])) };
    });
    promise.catch(() => pending.delete(team));
    pending.set(team, promise);
  }
  return promise;
}

export const preloadCharacters = () => Promise.all([loadCharacter("ct"), loadCharacter("tr")]);

/**
 * Cópia com materiais próprios (a cena muda a transparência por jogador). As roupas
 * (marcadas em userData.clothes pelo script) recebem um tom da cor do time.
 */
export function instantiateCharacter(asset: CharacterAsset, team: FpsTeam): THREE.Object3D {
  const object = asset.template.clone(true);
  const tint = new THREE.Color("#ffffff").lerp(new THREE.Color(TEAM_COLOR[team]), 0.55);
  const copies = new Map<THREE.Material, THREE.Material>();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const source = child.material as THREE.MeshStandardMaterial;
    let material = copies.get(source) as THREE.MeshStandardMaterial | undefined;
    if (!material) {
      material = source.clone();
      if (source.userData.clothes) material.color.copy(tint);
      copies.set(source, material);
    }
    child.material = material;
  });
  return object;
}
