import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { FpsTeam } from "../../../../games/fps/shared/map";

/**
 * Braços de primeira pessoa (client/public/models/fps/arms.glb, gerado por
 * scripts/games/fps/assets/build-arms.mjs): os dois braços inteiros com manga, do ombro às
 * pontas dos dedos, com esqueleto de verdade.
 *
 * Os dedos já vêm fechados em punho do conversor — isso não muda durante o jogo. O que muda
 * é onde a mão está: para cada arma a mão é levada ao ponto de agarre, e ombro e cotovelo
 * são resolvidos para trás, pelo triângulo. É o que faz o braço parecer preso a um corpo em
 * vez de um cano saindo da tela.
 */
const URL = "/models/fps/arms.glb";

/** O que o conversor mediu de cada mão, no espaço do modelo. */
type HandSpec = {
  bone: string;
  /** Vão do punho fechado: é por ele que passa o cabo ou o guarda-mão. */
  channel: [number, number, number];
  /** Eixo desse vão, do polegar para o dedinho. */
  along: [number, number, number];
  /** Para onde a palma olha. */
  palm: [number, number, number];
  wrist: [number, number, number];
  shoulder: [number, number, number];
  elbow: [number, number, number];
  radius: number;
};

export type ArmsAsset = {
  scene: THREE.Object3D;
  hands: { right: HandSpec; left: HandSpec };
};

/** Onde a mão tem de ficar, no espaço de quem chama. Os mesmos três números de um agarre. */
export type HandTarget = {
  at: THREE.Vector3;
  along: THREE.Vector3;
  palm: THREE.Vector3;
};

export type ArmSide = "right" | "left";

let pending: Promise<ArmsAsset> | undefined;

export function loadArms(): Promise<ArmsAsset> {
  if (!pending) {
    pending = new GLTFLoader().loadAsync(URL).then((gltf) => {
      const extras = gltf.scene.userData as { hands?: ArmsAsset["hands"] };
      if (!extras.hands) throw new Error("arms.glb sem as medidas das mãos");
      gltf.scene.traverse((object) => { if (object instanceof THREE.Mesh) object.userData.sharedAsset = true; });
      return { scene: gltf.scene, hands: extras.hands };
    });
    pending.catch(() => { pending = undefined; });
  }
  return pending;
}

/** Base ortonormal com `primary` no eixo Y e `secondary` puxando o X. */
function basis(primary: THREE.Vector3, secondary: THREE.Vector3): THREE.Matrix4 {
  const y = primary.clone().normalize();
  const x = secondary.clone().addScaledVector(y, -secondary.dot(y)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Matrix4().makeBasis(x, y, z);
}

/**
 * Para que lado o cotovelo aponta. O braço tem um grau de liberdade sobrando — o cotovelo
 * pode girar em volta da linha ombro-mão —, e sem escolher um lado ele sai em qualquer
 * posição. Cotovelo de gente cai para baixo e para fora.
 */
const POLE: Record<ArmSide, THREE.Vector3> = {
  right: new THREE.Vector3(0.55, -1, 0.15),
  left: new THREE.Vector3(-0.55, -1, 0.15),
};

export type ArmRig = {
  root: THREE.Object3D;
  /**
   * Move o ombro daquele lado, em metros no espaço do grupo. A arma na tela fica mais à
   * frente do que um corpo a poria: do mesmo ombro, a mão do cabo fica perto demais e a do
   * guarda-mão longe demais. Mover só o ombro de apoio resolve os dois, e a emenda fica fora
   * de quadro.
   */
  shift(side: ArmSide, delta: THREE.Vector3): void;
  /**
   * Leva a mão daquele lado ao agarre, resolvendo ombro e cotovelo, e devolve o quanto
   * faltou: zero quando o braço alcançou, e o vetor que falta quando o agarre está longe
   * demais. É com ele que `reach` acerta o ombro sem tabela por arma.
   */
  place(side: ArmSide, target: HandTarget): THREE.Vector3;
  /** Põe a mão no agarre, adiantando o ombro o quanto for preciso para ela chegar lá. */
  reach(side: ArmSide, target: HandTarget): void;
  /** Onde o ombro daquele lado está, no espaço do grupo. */
  shoulder(side: ArmSide): THREE.Vector3;
};

type Chain = {
  upper: THREE.Bone;
  fore: THREE.Bone;
  hand: THREE.Bone;
  /** Comprimentos de repouso dos dois segmentos. */
  upperLength: number;
  foreLength: number;
  /** O vão do punho e seus eixos, no espaço da própria mão. */
  channel: THREE.Vector3;
  along: THREE.Vector3;
  palm: THREE.Vector3;
};

const SLEEVE: Record<FpsTeam, string> = { ct: "#5d6a7d", tr: "#6b5a3c" };
/** Luva escura por cima da pele, igual à da mão do cabo: as duas mãos têm de combinar. */
const GLOVE = "#4a433c";

/**
 * Cópia dos braços com materiais próprios (a manga ganha a cor do time), pronta para posar.
 * `scale` cresce o conjunto: em primeira pessoa o braço é desenhado maior que o natural, ou
 * não alcança o guarda-mão, que a tela põe bem mais à frente do que o corpo poria. `sides`
 * diz quais braços aparecem; os ossos de ambos continuam lá, só a malha some.
 * A cópia é a do SkeletonUtils: clonar um modelo com pele à mão deixa as malhas apontando
 * para o esqueleto do original, e todos os jogadores se mexeriam juntos.
 */
export function instantiateArms(asset: ArmsAsset, team: FpsTeam, scale = 1, sides: readonly ArmSide[] = ["right", "left"]): ArmRig {
  const root = cloneSkinned(asset.scene);
  // Os dois braços vêm em nós separados por lado: quem quer só um esconde o outro. É o caso
  // da primeira pessoa, onde a mão do cabo é um modelo à parte e só o apoio é braço inteiro.
  root.traverse((child) => {
    const lado = child.name.split("__")[2] as ArmSide | undefined;
    if (lado && !sides.includes(lado)) child.visible = false;
  });
  // A escala entra antes de medir o braço: é com ela que a cinemática resolve o triângulo.
  root.scale.setScalar(scale);
  const copies = new Map<THREE.Material, THREE.Material>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const source = child.material as THREE.MeshStandardMaterial;
    let material = copies.get(source) as THREE.MeshStandardMaterial | undefined;
    if (!material) {
      material = source.clone();
      if (source.userData.clothes) material.color.set(SLEEVE[team]);
      else { material.map = null; material.color.set(GLOVE); material.roughness = 0.78; }
      copies.set(source, material);
    }
    child.material = material;
    child.frustumCulled = false;
  });
  root.updateMatrixWorld(true);

  const bone = (name: string): THREE.Bone => {
    let found: THREE.Bone | undefined;
    root.traverse((o) => { if (!found && (o as THREE.Bone).isBone && o.name === name) found = o as THREE.Bone; });
    if (!found) throw new Error(`osso ausente nos braços: ${name}`);
    return found;
  };

  const chains = {} as Record<ArmSide, Chain>;
  for (const side of ["right", "left"] as ArmSide[]) {
    const spec = asset.hands[side];
    const prefix = side === "right" ? "Right" : "Left";
    const hand = bone(spec.bone);
    const fore = hand.parent?.parent as THREE.Bone; // o rolo do antebraço fica no meio
    const upper = bone(`${prefix}Arm`);
    const at = (object: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
    // O vão e seus eixos passam para o espaço da mão: assim valem em qualquer pose dela.
    // O espaço do osso é o do arquivo, em centímetros — a conversão para metros está na raiz
    // do esqueleto —, então o vão volta para metros pela escala do próprio osso. Sem isso ele
    // sairia cem vezes maior e a mão iria parar longe da arma.
    const toHand = hand.matrixWorld.clone().invert();
    const rotateToHand = new THREE.Matrix4().extractRotation(toHand);
    const boneScale = hand.matrixWorld.getMaxScaleOnAxis();
    chains[side] = {
      upper, fore, hand,
      upperLength: at(upper).distanceTo(at(fore)),
      foreLength: at(fore).distanceTo(at(hand)),
      // O ponto vem do arquivo no tamanho original: cresce com o braço antes de virar medida
      // do osso, senão a mão fica deslocada da arma — e justamente onde o braço cresce mais.
      channel: new THREE.Vector3(...spec.channel).multiplyScalar(scale).applyMatrix4(toHand).multiplyScalar(boneScale),
      along: new THREE.Vector3(...spec.along).applyMatrix4(rotateToHand).normalize(),
      palm: new THREE.Vector3(...spec.palm).applyMatrix4(rotateToHand).normalize(),
    };
  }

  // Reaproveitados a cada pose: posar é por quadro quando a arma se mexe.
  const shoulderAt = new THREE.Vector3(), elbowAt = new THREE.Vector3(), handAt = new THREE.Vector3();
  const axis = new THREE.Vector3(), pole = new THREE.Vector3(), turn = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion(), worldTurn = new THREE.Quaternion();
  const from = new THREE.Vector3(), jointAt = new THREE.Vector3(), wanted = new THREE.Vector3();
  const handTurn = new THREE.Quaternion(), frame = new THREE.Matrix4(), rest = new THREE.Matrix4();
  const step = new THREE.Vector3(), missing = new THREE.Vector3();
  const gripPoint = new THREE.Vector3(), gripAlong = new THREE.Vector3(), gripPalm = new THREE.Vector3();
  const spaceTurn = new THREE.Quaternion();

  /** Gira `joint` para que `child` aponte ao ponto `goal` (tudo no mundo). */
  const aim = (joint: THREE.Bone, child: THREE.Object3D, goal: THREE.Vector3) => {
    joint.updateMatrixWorld(true);
    jointAt.setFromMatrixPosition(joint.matrixWorld);
    from.setFromMatrixPosition(child.matrixWorld).sub(jointAt).normalize();
    turn.setFromUnitVectors(from, wanted.copy(goal).sub(jointAt).normalize());
    joint.getWorldQuaternion(worldTurn);
    joint.parent!.getWorldQuaternion(parentTurn);
    joint.quaternion.copy(parentTurn.invert().multiply(turn).multiply(worldTurn));
    joint.updateMatrixWorld(true);
  };

  return {
    root,
    shift(side, delta) {
      const shoulder = chains[side].upper.parent as THREE.Bone;
      const parent = shoulder.parent!;
      parent.updateMatrixWorld(true);
      // `position` é medida no espaço do pai, que é o do arquivo (centímetros): os metros
      // pedidos passam pela escala e pela rotação desse pai.
      const scale = parent.matrixWorld.getMaxScaleOnAxis() || 1;
      shoulder.position.add(step.copy(delta).divideScalar(scale)
        .applyQuaternion(parent.getWorldQuaternion(worldTurn).invert()));
      shoulder.updateMatrixWorld(true);
    },
    reach(side, target) {
      // Três passadas bastam: cada uma leva o ombro pelo que faltou, e o que falta encolhe.
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        const falta = this.place(side, target);
        if (falta.lengthSq() < 1e-6) return;
        this.shift(side, falta);
      }
      this.place(side, target);
    },
    shoulder(side) {
      root.updateMatrixWorld(true);
      return new THREE.Vector3().setFromMatrixPosition(chains[side].upper.matrixWorld);
    },
    place(side, target) {
      const chain = chains[side];
      // O alvo vem no espaço de quem segura os braços (a arma), e a conta toda é feita no
      // mundo. Sem converter, o braço só encaixa com a arma na origem: em jogo ela está presa
      // à câmera, e a mão ia parar longe dela, num lugar diferente conforme o lado para onde
      // o jogador olhava ao nascer.
      root.updateWorldMatrix(true, true);
      gripPoint.copy(target.at);
      gripAlong.copy(target.along);
      gripPalm.copy(target.palm);
      if (root.parent) {
        gripPoint.applyMatrix4(root.parent.matrixWorld);
        root.parent.getWorldQuaternion(spaceTurn);
        gripAlong.applyQuaternion(spaceTurn);
        gripPalm.applyQuaternion(spaceTurn);
      }
      shoulderAt.setFromMatrixPosition(chain.upper.matrixWorld);

      // Onde a mão tem de ficar: a rotação que leva os eixos do punho aos do agarre, e a
      // posição que põe o vão exatamente no ponto agarrado.
      frame.copy(basis(gripAlong, gripPalm));
      rest.copy(basis(chain.along, chain.palm)).transpose();
      handTurn.setFromRotationMatrix(frame.multiply(rest));
      handAt.copy(chain.channel).applyQuaternion(handTurn).negate().add(gripPoint);

      // Triângulo ombro-cotovelo-mão: o cotovelo é o terceiro vértice, do lado do `POLE`.
      axis.copy(handAt).sub(shoulderAt);
      // Sem folga no alcance: o `clamp` do arco-cosseno já segura o arredondamento, e a folga
      // deixava um cotovelo dobrado de mentira no braço esticado.
      const reach = chain.upperLength + chain.foreLength;
      const distance = Math.min(axis.length(), reach) || 1e-4;
      axis.normalize();
      const alongAxis = (distance * distance + chain.upperLength * chain.upperLength - chain.foreLength * chain.foreLength) / (2 * distance);
      const outward = Math.sqrt(Math.max(0, chain.upperLength * chain.upperLength - alongAxis * alongAxis));
      pole.copy(POLE[side]).applyQuaternion(root.getWorldQuaternion(worldTurn));
      pole.addScaledVector(axis, -pole.dot(axis));
      if (pole.lengthSq() < 1e-8) pole.set(axis.y, -axis.x, 0);
      pole.normalize();
      elbowAt.copy(shoulderAt).addScaledVector(axis, alongAxis).addScaledVector(pole, outward);

      aim(chain.upper, chain.fore, elbowAt);
      aim(chain.fore, chain.hand, handAt);
      // Mão: a rotação sai inteira do agarre, e a posição vem de onde o antebraço a deixou.
      chain.hand.parent!.getWorldQuaternion(parentTurn);
      chain.hand.quaternion.copy(parentTurn.invert().multiply(handTurn));
      chain.hand.updateMatrixWorld(true);
      return missing.copy(handAt).sub(jointAt.setFromMatrixPosition(chain.hand.matrixWorld));
    },
  };
}
