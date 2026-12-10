import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsTeam } from "../../../../games/fps/shared/map";

/**
 * Soldados dos dois times, gerados por scripts/games/fps/assets/build-characters.mjs:
 * pés na origem, 1,83 m, olhando para -Z, braços já na pose de segurar a arma.
 *
 * O modelo vem cortado em peças (`parte__material` em cada nó) com os pontos de articulação
 * em scene.extras.parts. Aqui essas peças voltam a ser uma hierarquia — cabeça no pescoço,
 * braços nos ombros, pernas nos quadris — e `poseCharacter` as move por código. É o que dá
 * pernas que andam, cabeça que olha para onde a pessoa mira e braço que dá o coice do tiro,
 * sem esqueleto nem animação no arquivo.
 */
const MODEL_URL: Record<FpsTeam, string> = { ct: "/models/fps/ct.glb", tr: "/models/fps/tr.glb" };
/** Azul do CT e laranja do TR, usados no uniforme, no nome e no placar. */
export const TEAM_COLOR: Record<FpsTeam, string> = { ct: "#4b8ff0", tr: "#f08a2c" };
export const TEAM_NAME: Record<FpsTeam, string> = { ct: "Contraterroristas", tr: "Terroristas" };

export const CHARACTER_PARTS = ["torso", "head", "armL", "armR", "legL", "legR"] as const;
export type CharacterPart = typeof CHARACTER_PARTS[number];

export type CharacterAsset = {
  template: THREE.Object3D;
  rightHand: THREE.Vector3;
  pivots: Record<CharacterPart, THREE.Vector3>;
};

/** Peças articuladas de um avatar, prontas para `poseCharacter`. */
export type CharacterRig = {
  root: THREE.Group;
  parts: Record<CharacterPart, THREE.Group>;
  /** Mão direita (filha do braço direito): é onde a arma entra. */
  hand: THREE.Group;
  /** Altura da cintura: é o pivô do tronco, e a pose desloca o corpo a partir dela. */
  waist: number;
};

const pending = new Map<FpsTeam, Promise<CharacterAsset>>();

export function loadCharacter(team: FpsTeam): Promise<CharacterAsset> {
  let promise = pending.get(team);
  if (!promise) {
    promise = new GLTFLoader().loadAsync(MODEL_URL[team]).then((gltf) => {
      const extras = gltf.scene.userData as { rightHand?: [number, number, number]; parts?: Record<string, [number, number, number]> };
      gltf.scene.traverse((object) => { if (object instanceof THREE.Mesh) object.userData.sharedAsset = true; });
      const pivots = Object.fromEntries(CHARACTER_PARTS.map((part) =>
        [part, new THREE.Vector3(...(extras.parts?.[part] ?? [0, 0, 0]))])) as Record<CharacterPart, THREE.Vector3>;
      return { template: gltf.scene, rightHand: new THREE.Vector3(...(extras.rightHand ?? [0.15, 1.25, -0.1])), pivots };
    });
    promise.catch(() => pending.delete(team));
    pending.set(team, promise);
  }
  return promise;
}

export const preloadCharacters = () => Promise.all([loadCharacter("ct"), loadCharacter("tr")]);

/**
 * Cópia com materiais próprios (a cena muda a transparência por jogador), montada como
 * hierarquia de peças. As roupas (marcadas em userData.clothes pelo script) recebem um tom
 * da cor do time. Nó sem prefixo de peça — um modelo antigo, de uma peça só — vai para o
 * tronco: o avatar aparece inteiro, só não anima.
 */
export function instantiateCharacter(asset: CharacterAsset, team: FpsTeam): CharacterRig {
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

  const root = new THREE.Group();
  const parts = Object.fromEntries(CHARACTER_PARTS.map((part) => {
    const group = new THREE.Group();
    group.position.copy(asset.pivots[part]);
    return [part, group];
  })) as Record<CharacterPart, THREE.Group>;
  // Cabeça e braços penduram no tronco: inclinar o tronco leva o resto do corpo de cima junto.
  parts.torso.add(parts.head, parts.armL, parts.armR);
  root.add(parts.torso, parts.legL, parts.legR);

  for (const child of [...object.children]) {
    const name = child.name.split("__")[0] as CharacterPart;
    (parts[name] ?? parts.torso).add(child);
  }

  const hand = new THREE.Group();
  hand.position.copy(asset.rightHand).sub(asset.pivots.armR);
  parts.armR.add(hand);
  return { root, parts, hand, waist: asset.pivots.torso.y };
}

/** Estado que o avatar precisa mostrar. Ângulos em radianos, velocidades em metros. */
export type CharacterPose = {
  /** Velocidade horizontal, para a amplitude e a cadência da passada. */
  speed: number;
  /** Fase da passada, acumulada pela cena a partir do caminho andado. */
  stride: number;
  /** 0 de pé, 1 agachado. */
  crouch: number;
  /** Para onde olha (positivo é para cima). */
  pitch: number;
  /** Fora do chão: as pernas recolhem. */
  airborne: boolean;
  /** 0 a 1 decaindo desde o disparo: é o coice que se vê de fora. */
  kick: number;
};

const SWING = 0.72;

/**
 * Põe o avatar na pose do estado. Chamada por quadro para cada jogador visível — por isso
 * só escreve rotações em grupos que já existem, sem alocar nada.
 */
export function poseCharacter(rig: CharacterRig, pose: CharacterPose): void {
  const { parts } = rig;
  const gait = Math.min(1, pose.speed / 6.35);
  const swing = pose.airborne ? 0 : Math.sin(pose.stride) * SWING * gait;
  const crouch = Math.max(0, Math.min(1, pose.crouch));

  // Pernas: passada alternada; agachado elas vão à frente, como quem dobra o joelho; no ar,
  // recolhem as duas.
  const tuck = pose.airborne ? 0.5 : crouch * 0.6;
  parts.legL.rotation.x = tuck + swing;
  parts.legR.rotation.x = tuck - swing;

  // Tronco: inclina à frente ao agachar (girando na cintura) e recua no coice do tiro.
  parts.torso.rotation.x = crouch * 0.22 - pose.kick * 0.05;
  parts.torso.position.y = rig.waist - crouch * 0.06;

  // Braços: sobem no coice e balançam de leve com a passada (seguram a arma, não soltam).
  const arms = -pose.kick * 0.16 + swing * 0.1;
  parts.armL.rotation.x = arms;
  parts.armR.rotation.x = arms;

  // Cabeça: olha para onde a pessoa mira, descontando o que o tronco já inclinou.
  parts.head.rotation.x = Math.max(-0.7, Math.min(0.7, pose.pitch * 0.75)) - parts.torso.rotation.x;
}
