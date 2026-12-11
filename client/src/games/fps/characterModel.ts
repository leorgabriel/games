import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { FpsTeam } from "../../../../games/fps/shared/map";

/**
 * Soldados dos dois times, gerados por scripts/games/fps/assets/build-characters.mjs:
 * pés na origem, 1,83 m, olhando para -Z, braços já na pose de segurar a arma.
 *
 * O modelo vem com o esqueleto do arquivo original e os pesos da pele. Aqui `poseCharacter`
 * gira osso — quadril, cintura, pescoço, ombros, coxas e joelhos — e a pele acompanha sem
 * emenda. É o que dá pernas que andam, cabeça que olha para onde a pessoa mira e braço que
 * dá o coice do tiro, sem nenhuma animação gravada no arquivo.
 */
const MODEL_URL: Record<FpsTeam, string> = { ct: "/models/fps/ct.glb", tr: "/models/fps/tr.glb" };
/** Azul do CT e laranja do TR, usados no uniforme, no nome e no placar. */
export const TEAM_COLOR: Record<FpsTeam, string> = { ct: "#4b8ff0", tr: "#f08a2c" };
export const TEAM_NAME: Record<FpsTeam, string> = { ct: "Contraterroristas", tr: "Terroristas" };

/** As juntas que o jogo move. O conversor acha o osso de cada uma e grava o nome no arquivo. */
export const CHARACTER_JOINTS = ["hips", "spine", "head", "armL", "armR", "legL", "legR", "shinL", "shinR", "handR"] as const;
export type CharacterJoint = typeof CHARACTER_JOINTS[number];

/**
 * De quem cada junta herda o giro. Como cada junta é posta em ângulo absoluto (a cabeça olha
 * para onde a pessoa mira, não para onde o tronco a deixou), é preciso descontar o giro de
 * quem a segura — e é esta tabela que diz quem é.
 */
const HELD_BY: Record<CharacterJoint, CharacterJoint | null> = {
  hips: null, spine: "hips", head: "spine", armL: "spine", armR: "spine",
  legL: "hips", legR: "hips", shinL: "legL", shinR: "legR", handR: null,
};

export type CharacterAsset = {
  scene: THREE.Object3D;
  joints: Record<CharacterJoint, string>;
  /** Ponto da mão direita onde a arma entra, medido no arquivo. */
  rightHand: THREE.Vector3;
};

/** Um avatar montado, pronto para `poseCharacter`. */
export type CharacterRig = {
  root: THREE.Object3D;
  bones: Record<CharacterJoint, THREE.Bone>;
  /** Nó dentro da mão direita, sem giro nem escala de osso: é onde a arma entra. */
  hand: THREE.Object3D;
  /** Altura do quadril e comprimentos de coxa e canela, para a cinemática das pernas. */
  hip: number;
  thigh: number;
  shin: number;
  /** Medidas de repouso, para pôr cada junta num ângulo absoluto sem recalcular a árvore. */
  rest: Record<CharacterJoint, { world: THREE.Quaternion; fromParent: THREE.Quaternion }>;
  /** Posição de repouso do quadril e para onde empurrá-la ao baixar o corpo um metro. */
  hipAt: THREE.Vector3;
  hipDown: THREE.Vector3;
};

const pending = new Map<FpsTeam, Promise<CharacterAsset>>();

export function loadCharacter(team: FpsTeam): Promise<CharacterAsset> {
  let promise = pending.get(team);
  if (!promise) {
    promise = new GLTFLoader().loadAsync(MODEL_URL[team]).then((gltf) => {
      const extras = gltf.scene.userData as { rightHand?: [number, number, number]; joints?: Record<CharacterJoint, string> };
      gltf.scene.traverse((object) => { if (object instanceof THREE.Mesh) object.userData.sharedAsset = true; });
      const joints = Object.fromEntries(CHARACTER_JOINTS.map((joint) =>
        [joint, extras.joints?.[joint] ?? ""])) as Record<CharacterJoint, string>;
      return { scene: gltf.scene, joints, rightHand: new THREE.Vector3(...(extras.rightHand ?? [0.15, 1.25, -0.1])) };
    });
    promise.catch(() => pending.delete(team));
    pending.set(team, promise);
  }
  return promise;
}

export const preloadCharacters = () => Promise.all([loadCharacter("ct"), loadCharacter("tr")]);

/**
 * Cópia com materiais próprios (a cena muda a transparência por jogador). As roupas
 * (marcadas em userData.clothes pelo script) recebem um tom da cor do time. A cópia é a do
 * SkeletonUtils: uma cópia comum partilharia o esqueleto, e todos os jogadores andariam na
 * mesma pose.
 */
export function instantiateCharacter(asset: CharacterAsset, team: FpsTeam): CharacterRig {
  const root = cloneSkinned(asset.scene);
  const tint = new THREE.Color("#ffffff").lerp(new THREE.Color(TEAM_COLOR[team]), 0.55);
  const copies = new Map<THREE.Material, THREE.Material>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const source = child.material as THREE.MeshStandardMaterial;
    let material = copies.get(source) as THREE.MeshStandardMaterial | undefined;
    if (!material) {
      material = source.clone();
      if (source.userData.clothes) material.color.copy(tint);
      copies.set(source, material);
    }
    child.material = material;
    child.frustumCulled = false;
  });

  root.updateMatrixWorld(true);
  const found = new Map<string, THREE.Bone>();
  root.traverse((object) => { if ((object as THREE.Bone).isBone) found.set(object.name, object as THREE.Bone); });
  const bone = (joint: CharacterJoint) => {
    const result = found.get(asset.joints[joint]);
    if (!result) throw new Error(`osso ausente para a junta ${joint}: ${asset.joints[joint]}`);
    return result;
  };
  const bones = Object.fromEntries(CHARACTER_JOINTS.map((joint) => [joint, bone(joint)])) as Record<CharacterJoint, THREE.Bone>;

  // Medidas de repouso de cada junta: o giro dela no mundo e o do osso que a segura. Com
  // estes dois a pose sai por conta direta, sem percorrer a árvore a cada quadro.
  const rest = Object.fromEntries(CHARACTER_JOINTS.map((joint) => {
    const self = bones[joint];
    return [joint, {
      world: self.getWorldQuaternion(new THREE.Quaternion()),
      fromParent: self.parent!.getWorldQuaternion(new THREE.Quaternion()).invert(),
    }];
  })) as CharacterRig["rest"];

  const at = (object: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
  // Posição de repouso do quadril no espaço do osso pai, que é onde `position` é medida.
  const hipAt = bones.hips.position.clone();
  const kneeAt = at(bones.shinL).lerp(at(bones.shinR), 0.5);
  const thighAt = at(bones.legL).lerp(at(bones.legR), 0.5);
  // O espaço do osso é o do arquivo original (centímetros): um metro de mundo vale bem mais
  // ali dentro, e o giro do pai ainda o inclina.
  const hipScale = bones.hips.parent!.matrixWorld.getMaxScaleOnAxis() || 1;
  const hipDown = new THREE.Vector3(0, -1 / hipScale, 0)
    .applyQuaternion(bones.hips.parent!.getWorldQuaternion(new THREE.Quaternion()).invert());

  // A arma entra num nó dentro da mão: sem o giro nem a escala do osso, ela chega no mesmo
  // lugar de sempre e passa a acompanhar a mão de verdade.
  const hand = new THREE.Object3D();
  const handScale = bones.handR.matrixWorld.getMaxScaleOnAxis() || 1;
  hand.position.copy(asset.rightHand).applyMatrix4(bones.handR.matrixWorld.clone().invert());
  hand.quaternion.copy(bones.handR.getWorldQuaternion(new THREE.Quaternion()).invert());
  hand.scale.setScalar(1 / handScale);
  bones.handR.add(hand);

  // A canela vai do joelho até a sola, não até o tornozelo: assim o alvo da cinemática é o
  // ponto que encosta no chão, e é o chão que decide a pose da perna.
  return {
    root, bones, hand, rest, hipAt, hipDown,
    hip: thighAt.y, thigh: thighAt.y - kneeAt.y, shin: kneeAt.y,
  };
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
  /** Tranco de quem levou tiro (radianos): tronco para a frente (+) ou para trás (-) e de lado. */
  flinchPitch?: number;
  flinchRoll?: number;
  /** Tranco extra só da cabeça (tiro na cabeça). */
  flinchHead?: number;
  /** 0 a 1: joelhos cedendo na queda da morte (ver `fallPose`). */
  buckle?: number;
};

/** Duração da queda da morte. */
export const FALL_MS = 600;

/**
 * Para que lado o corpo cai: +1 para trás, -1 para a frente. O modelo olha para -Z girado
 * por `yaw`; um projétil que vem de frente (contra o olhar) derruba para trás.
 */
export function fallDirection(yaw: number, dir: { x: number; z: number }): 1 | -1 {
  const forwardX = -Math.sin(yaw), forwardZ = -Math.cos(yaw);
  return dir.x * forwardX + dir.z * forwardZ < 0 ? 1 : -1;
}

export type FallState = { tilt: number; buckle: number; lift: number };

/**
 * Queda procedural da morte, `elapsed` em ms desde o golpe. Os joelhos cedem primeiro, depois
 * o corpo tomba como quem perde o apoio (acelerando) e termina deitado. `tilt` gira o avatar
 * inteiro em torno dos pés (eixo X local; positivo é para trás) e `lift` levanta o corpo
 * deitado para não afundar no chão.
 */
export function fallPose(elapsed: number, direction: 1 | -1, out: FallState): FallState {
  const t = clamp(elapsed / FALL_MS, 0, 1);
  out.buckle = t < 0.35 ? t / 0.35 : 1 - ((t - 0.35) / 0.65) * 0.55;
  const u = clamp((t - 0.12) / 0.88, 0, 1);
  const angle = (Math.PI / 2) * u * u;
  out.tilt = direction * angle;
  out.lift = 0.14 * Math.sin(angle);
  return out;
}

/** Tranco ao levar tiro: sobe em 25 ms e some até 150 ms. `elapsed` em ms desde o acerto. */
export function flinchAmount(elapsed: number): number {
  if (elapsed < 0 || elapsed >= 150) return 0;
  return elapsed < 25 ? elapsed / 25 : 1 - (elapsed - 25) / 125;
}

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
/** Quanto o quadril desce (m) no agachado completo: joelhos dobrados, um pé à frente. */
export const CROUCH_DROP = 0.42;
/** Inclinação extra do tronco no agachado (rad). */
const CROUCH_LEAN = 0.2;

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
 * Ângulos de coxa e canela para o pé cair em (`footY`, `footZ`), medidos a partir do quadril
 * que está a `hipY` do chão. É o triângulo de sempre: sabendo os três lados saem os dois
 * ângulos, e o joelho dobra para a frente porque é assim que dobra o de gente.
 */
function solveLeg(out: { thigh: number; shin: number }, hipY: number, footY: number, footZ: number, upper: number, lower: number): void {
  const dy = footY - hipY, dz = footZ;
  // Alcance cheio, sem folga: com folga a perna esticada ainda pedia uns graus de joelho (um
  // milímetro a menos de alcance vira três graus), e o soldado ficava sempre meio agachado.
  // O `clamp` do arco-cosseno é que cuida do arredondamento.
  const reach = upper + lower;
  const distance = Math.min(Math.hypot(dy, dz), reach) || 1e-4;
  const line = Math.atan2(-dz, -dy);
  const atHip = Math.acos(clamp((distance * distance + upper * upper - lower * lower) / (2 * distance * upper), -1, 1));
  const atFoot = Math.acos(clamp((distance * distance + lower * lower - upper * upper) / (2 * distance * lower), -1, 1));
  out.thigh = line + atHip;
  out.shin = -(atHip + atFoot);
}

/** Estado interno da pose, reaproveitado para não alocar por quadro e por jogador. */
const left = { y: 0, z: 0 };
const right = { y: 0, z: 0 };
const legL = { thigh: 0, shin: 0 };
const legR = { thigh: 0, shin: 0 };
const spin = new THREE.Euler();
const turn = Object.fromEntries(CHARACTER_JOINTS.map((joint) => [joint, new THREE.Quaternion()])) as Record<CharacterJoint, THREE.Quaternion>;
const scratch = new THREE.Quaternion();

/**
 * Põe o avatar na pose do estado. Chamada por quadro para cada jogador visível — por isso
 * só escreve em ossos que já existem, sem alocar nada.
 */
export function poseCharacter(rig: CharacterRig, pose: CharacterPose): void {
  const { bones, rest } = rig;
  // Perto de parado a passada se desfaz: a fase anda com a distância, então sem isto as
  // pernas congelariam no meio de um passo em vez de voltar a ficar embaixo do corpo.
  const gait = clamp(pose.speed / 1.4, 0, 1);
  const crouch = clamp(pose.crouch, 0, 1);

  /**
   * Põe a junta num ângulo absoluto: `pitch` e `yaw` são medidos no mundo, a partir da pose
   * de repouso, e o giro de quem a segura é descontado. A conta é só com quatérnios
   * guardados, sem mexer na árvore.
   */
  const aim = (joint: CharacterJoint, pitch: number, yaw = 0, roll = 0) => {
    const wanted = turn[joint].setFromEuler(spin.set(pitch, yaw, roll, "YXZ"));
    const holder = HELD_BY[joint];
    const bone = bones[joint];
    bone.quaternion.copy(rest[joint].fromParent);
    if (holder) bone.quaternion.multiply(scratch.copy(turn[holder]).invert());
    bone.quaternion.multiply(wanted).multiply(rest[joint].world);
  };

  let drop = 0;
  const buckle = clamp(pose.buckle ?? 0, 0, 1);
  if (buckle > 0) {
    // Morrendo: o quadril despenca e os pés ficam no chão, então os joelhos dobram sozinhos.
    drop = buckle * 0.42;
    solveLeg(legL, rig.hip - drop, 0, -0.08, rig.thigh, rig.shin);
    solveLeg(legR, rig.hip - drop, 0, 0.06, rig.thigh, rig.shin);
  } else if (pose.airborne) {
    // No ar as duas pernas recolhem, a de trás mais que a da frente.
    legL.thigh = 0.55; legL.shin = -0.8;
    legR.thigh = 0.3; legR.shin = -1.1;
  } else {
    footCycle(pose.stride, left);
    footCycle(pose.stride + Math.PI, right);
    left.z *= gait; left.y *= gait;
    right.z *= gait; right.y *= gait;
    // O quadril desce o bastante para a perna mais esticada ainda alcançar o chão. Daí sai
    // sozinho o sobe-e-desce do andar: alto no meio do apoio, baixo quando os pés se abrem.
    const reach = rig.thigh + rig.shin;
    const need = (foot: { y: number; z: number }) => rig.hip - Math.sqrt(Math.max(0.01, reach * reach - foot.z * foot.z)) - foot.y;
    drop = Math.min(MAX_DROP, Math.max(0, Math.max(need(left), need(right))));
    if (crouch > 0) {
      // Agachado: quadril desce, pé esquerdo à frente e direito atrás (base de tiro).
      drop = Math.max(drop, crouch * CROUCH_DROP);
      left.z += crouch * 0.18; right.z -= crouch * 0.2;
    }
    const hipY = rig.hip - drop;
    solveLeg(legL, hipY, left.y, left.z, rig.thigh, rig.shin);
    solveLeg(legR, hipY, right.y, right.z, rig.thigh, rig.shin);
  }
  bones.hips.position.copy(rig.hipAt).addScaledVector(rig.hipDown, drop);

  // Tronco: inclina à frente ao agachar (girando na cintura), recua no coice do tiro e
  // torce de leve com a passada, que é o que tira o ar de boneco.
  const swing = pose.airborne ? 0 : Math.sin(pose.stride) * gait;
  const flinchPitch = pose.flinchPitch ?? 0, flinchRoll = pose.flinchRoll ?? 0;
  const lean = crouch * (0.22 + CROUCH_LEAN) - pose.kick * 0.05 + (pose.airborne ? 0 : 0.06 * gait) + flinchPitch + buckle * 0.35;
  aim("hips", 0, 0);
  aim("spine", lean, -swing * 0.09, flinchRoll);
  // Cabeça e braços em ângulo absoluto: a cabeça olha para onde a pessoa mira, aconteça o
  // que acontecer com o tronco, e os braços seguram a arma sem sair com a torção da passada.
  aim("head", clamp(pose.pitch * 0.75, -0.7, 0.7) + flinchPitch * 0.8 + (pose.flinchHead ?? 0), 0, flinchRoll * 1.2);
  const arms = lean - pose.kick * 0.16 + swing * 0.1;
  aim("armL", arms);
  aim("armR", arms);
  aim("legL", legL.thigh);
  aim("legR", legR.thigh);
  // O joelho dobra em relação à coxa, e aqui o ângulo é absoluto: soma-se a coxa.
  aim("shinL", legL.thigh + legL.shin);
  aim("shinR", legR.thigh + legR.shin);
}
