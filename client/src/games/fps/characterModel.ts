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

export const CHARACTER_PARTS = ["torso", "head", "armL", "armR", "legL", "legR", "shinL", "shinR"] as const;
export type CharacterPart = typeof CHARACTER_PARTS[number];

export type CharacterAsset = {
  template: THREE.Object3D;
  rightHand: THREE.Vector3;
  pivots: Record<CharacterPart, THREE.Vector3>;
};

/** Peças articuladas de um avatar, prontas para `poseCharacter`. */
export type CharacterRig = {
  root: THREE.Group;
  /** Quadril: tudo o que é corpo pendura aqui, e é ele que sobe e desce na passada. */
  pelvis: THREE.Group;
  parts: Record<CharacterPart, THREE.Group>;
  /** Mão direita (filha do braço direito): é onde a arma entra. */
  hand: THREE.Group;
  /** Altura da cintura: é o pivô do tronco, e a pose desloca o corpo a partir dela. */
  waist: number;
  /** Altura do quadril e comprimentos de coxa e canela, para a cinemática das pernas. */
  hip: number;
  thigh: number;
  shin: number;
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
  const pelvis = new THREE.Group();
  root.add(pelvis);
  const parts = Object.fromEntries(CHARACTER_PARTS.map((part) => {
    const group = new THREE.Group();
    group.position.copy(asset.pivots[part]);
    return [part, group];
  })) as Record<CharacterPart, THREE.Group>;
  // O corpo é uma árvore de juntas. Cada pivô vem do arquivo em medida absoluta, então ao
  // pendurar uma peça na outra desconta-se o pivô de quem a segura — senão a peça soma as
  // duas alturas e sai voando (era o que punha a cabeça a dois metros e meio do chão).
  const joint = (parent: CharacterPart, ...children: CharacterPart[]) => {
    for (const child of children) {
      parts[child].position.sub(asset.pivots[parent]);
      parts[parent].add(parts[child]);
    }
  };
  // Cabeça e braços penduram no tronco: inclinar o tronco leva o resto do corpo de cima junto.
  joint("torso", "head", "armL", "armR");
  // A canela pendura no joelho, e o joelho é filho da coxa: é esta junta a mais que permite
  // ao pé ficar no chão enquanto a perna avança.
  joint("legL", "shinL");
  joint("legR", "shinR");
  pelvis.add(parts.torso, parts.legL, parts.legR);

  for (const child of [...object.children]) {
    const name = child.name.split("__")[0] as CharacterPart;
    (parts[name] ?? parts.torso).add(child);
  }

  const hand = new THREE.Group();
  hand.position.copy(asset.rightHand).sub(asset.pivots.armR);
  parts.armR.add(hand);
  const hip = (asset.pivots.legL.y + asset.pivots.legR.y) / 2;
  const knee = (asset.pivots.shinL.y + asset.pivots.shinR.y) / 2;
  // A canela vai do joelho até a sola, não até o tornozelo: assim o alvo da cinemática é o
  // ponto que encosta no chão, e é o chão que decide a pose da perna.
  return { root, pelvis, parts, hand, waist: asset.pivots.torso.y, hip, thigh: hip - knee, shin: knee };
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

/**
 * Fase da passada por metro caminhado: um ciclo inteiro (dois passos) a cada 1,2 m. A cena
 * acumula a fase pelo caminho andado, e não pelo tempo, por isso a cadência acompanha a
 * velocidade sozinha e o pé plantado não patina.
 */
export const STRIDE_PER_METER = (Math.PI * 2) / 1.2;
/** Meio passo: é exatamente o que o pé plantado recua enquanto o corpo anda meio ciclo. */
const STEP = Math.PI / 2 / STRIDE_PER_METER;
/** Altura que o pé levanta no balanço. */
const LIFT = 0.12;
/** Quanto o quadril pode baixar para o pé alcançar o chão no fim do passo. Mais do que isto
 * e o corpo visto ficaria mais baixo que a caixa de acerto do servidor. */
const MAX_DROP = 0.05;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Onde o pé deste lado está no ciclo, em relação ao quadril: `z` para a frente é negativo
 * (o modelo olha para -Z) e `y` é a altura da sola.
 *
 * Meio ciclo apoiado, meio no ar. No apoio o pé recua em linha reta à velocidade do corpo —
 * é isso que tira o deslizamento —, e no balanço volta à frente levantando num arco.
 */
function footCycle(phase: number, out: { y: number; z: number }): void {
  const u = ((phase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  if (u < Math.PI) {
    const t = u / Math.PI;
    out.z = STEP * (2 * t - 1);
    out.y = 0;
  } else {
    const t = (u - Math.PI) / Math.PI;
    out.z = STEP * (1 - 2 * t);
    out.y = LIFT * Math.sin(Math.PI * t);
  }
}

/**
 * Gira coxa e canela para o pé cair em (`footY`, `footZ`), medidos a partir do quadril que
 * está a `hipY` do chão. É o triângulo de sempre: sabendo os três lados saem os dois
 * ângulos, e o joelho dobra para a frente porque é assim que dobra o de gente.
 */
function solveLeg(thigh: THREE.Object3D, shin: THREE.Object3D, hipY: number, footY: number, footZ: number, upper: number, lower: number): void {
  const dy = footY - hipY, dz = footZ;
  // Alcance cheio, sem folga: com folga a perna esticada ainda pedia uns graus de joelho (um
  // milímetro a menos de alcance vira três graus), e o soldado ficava sempre meio agachado.
  // O `clamp` do arco-cosseno é que cuida do arredondamento.
  const reach = upper + lower;
  const distance = Math.min(Math.hypot(dy, dz), reach) || 1e-4;
  const line = Math.atan2(-dz, -dy);
  const atHip = Math.acos(clamp((distance * distance + upper * upper - lower * lower) / (2 * distance * upper), -1, 1));
  const atFoot = Math.acos(clamp((distance * distance + lower * lower - upper * upper) / (2 * distance * lower), -1, 1));
  thigh.rotation.x = line + atHip;
  shin.rotation.x = -(atHip + atFoot);
}

/** Estado interno da pose, reaproveitado para não alocar por quadro e por jogador. */
const left = { y: 0, z: 0 };
const right = { y: 0, z: 0 };

/**
 * Põe o avatar na pose do estado. Chamada por quadro para cada jogador visível — por isso
 * só escreve rotações em grupos que já existem, sem alocar nada.
 */
export function poseCharacter(rig: CharacterRig, pose: CharacterPose): void {
  const { parts } = rig;
  // Perto de parado a passada se desfaz: a fase anda com a distância, então sem isto as
  // pernas congelariam no meio de um passo em vez de voltar a ficar embaixo do corpo.
  const gait = clamp(pose.speed / 1.4, 0, 1);
  const crouch = clamp(pose.crouch, 0, 1);

  if (pose.airborne) {
    // No ar as duas pernas recolhem, a de trás mais que a da frente.
    parts.legL.rotation.x = 0.55; parts.shinL.rotation.x = -0.8;
    parts.legR.rotation.x = 0.3; parts.shinR.rotation.x = -1.1;
    rig.pelvis.position.y = 0;
  } else {
    footCycle(pose.stride, left);
    footCycle(pose.stride + Math.PI, right);
    left.z *= gait; left.y *= gait;
    right.z *= gait; right.y *= gait;
    // O quadril desce o bastante para a perna mais esticada ainda alcançar o chão. Daí sai
    // sozinho o sobe-e-desce do andar: alto no meio do apoio, baixo quando os pés se abrem.
    const reach = rig.thigh + rig.shin;
    const need = (foot: { y: number; z: number }) => rig.hip - Math.sqrt(Math.max(0.01, reach * reach - foot.z * foot.z)) - foot.y;
    const drop = Math.min(MAX_DROP, Math.max(0, Math.max(need(left), need(right))));
    rig.pelvis.position.y = -drop;
    const hipY = rig.hip - drop;
    solveLeg(parts.legL, parts.shinL, hipY, left.y, left.z, rig.thigh, rig.shin);
    solveLeg(parts.legR, parts.shinR, hipY, right.y, right.z, rig.thigh, rig.shin);
  }

  // Tronco: inclina à frente ao agachar (girando na cintura), recua no coice do tiro e
  // torce de leve com a passada, que é o que tira o ar de boneco.
  const swing = pose.airborne ? 0 : Math.sin(pose.stride) * gait;
  parts.torso.rotation.x = crouch * 0.22 - pose.kick * 0.05 + (pose.airborne ? 0 : 0.06 * gait);
  parts.torso.rotation.y = -swing * 0.09;
  parts.torso.position.y = rig.waist - crouch * 0.06;

  // Braços: sobem no coice e balançam de leve com a passada (seguram a arma, não soltam).
  const arms = -pose.kick * 0.16 + swing * 0.1;
  parts.armL.rotation.x = arms;
  parts.armR.rotation.x = arms;

  // Cabeça: olha para onde a pessoa mira, descontando o que o tronco já inclinou.
  parts.head.rotation.x = clamp(pose.pitch * 0.75, -0.7, 0.7) - parts.torso.rotation.x;
  parts.head.rotation.y = -parts.torso.rotation.y;
}
