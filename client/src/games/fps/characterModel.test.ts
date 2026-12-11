import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CHARACTER_JOINTS, instantiateCharacter, poseCharacter, type CharacterAsset, type CharacterJoint } from "./characterModel";

/**
 * Um esqueleto de mentira com as medidas de um soldado de verdade, em centímetros sob uma
 * raiz encolhida — é assim que os arquivos vêm, com a conversão de unidade no nó de cima.
 * Alguns ossos repousam tortos de propósito: num esqueleto de verdade quase nenhum osso
 * repousa alinhado com os eixos do mundo, e a pose tem de valer mesmo assim.
 */
const BONES: Record<string, { at: [number, number, number]; parent?: string; tilt?: number }> = {
  hips: { at: [0, 97.4, 0] },
  spine: { at: [0, 110, 0], parent: "hips" },
  chest: { at: [0, 130, 0], parent: "spine", tilt: 0.3 },
  neck: { at: [0, 154, 0], parent: "chest" },
  shoulderL: { at: [-12, 148, 0], parent: "chest" },
  shoulderR: { at: [12, 148, 0], parent: "chest" },
  armL: { at: [-21, 148, 0], parent: "shoulderL", tilt: 1.2 },
  armR: { at: [21, 148, 0], parent: "shoulderR", tilt: -1.2 },
  legL: { at: [-9, 97.4, 0], parent: "hips", tilt: Math.PI },
  legR: { at: [9, 97.4, 0], parent: "hips", tilt: Math.PI },
  shinL: { at: [-9, 52.6, 0], parent: "legL", tilt: Math.PI },
  shinR: { at: [9, 52.6, 0], parent: "legR", tilt: Math.PI },
  footL: { at: [-9, 0, 0], parent: "shinL" },
  footR: { at: [9, 0, 0], parent: "shinR" },
  handR: { at: [16, 125, -10], parent: "armR", tilt: 0.8 },
  handL: { at: [-16, 125, -10], parent: "armL", tilt: -0.8 },
};

const JOINTS: Record<CharacterJoint, string> = {
  hips: "hips", spine: "spine", head: "neck", armL: "armL", armR: "armR",
  legL: "legL", legR: "legR", shinL: "shinL", shinR: "shinR", handR: "handR",
};
const RIGHT_HAND: [number, number, number] = [0.16, 1.25, -0.1];

function asset(): CharacterAsset {
  const scene = new THREE.Object3D();
  // A raiz converte centímetro em metro, como no arquivo de verdade.
  const unit = new THREE.Bone();
  unit.scale.setScalar(0.01);
  scene.add(unit);
  const made = new Map<string, THREE.Bone>();
  for (const name of Object.keys(BONES)) {
    const bone = new THREE.Bone();
    bone.name = name;
    made.set(name, bone);
  }
  // Pais primeiro: cada osso é posto no ponto da tabela, no espaço de quem já está no lugar.
  for (const [name, spec] of Object.entries(BONES)) {
    const bone = made.get(name)!;
    (spec.parent ? made.get(spec.parent)! : unit).add(bone);
    scene.updateMatrixWorld(true);
    bone.position.copy(bone.parent!.worldToLocal(new THREE.Vector3(...spec.at).multiplyScalar(0.01)));
    if (spec.tilt) bone.rotateX(spec.tilt);
    scene.updateMatrixWorld(true);
  }
  return { scene, joints: JOINTS, rightHand: new THREE.Vector3(...RIGHT_HAND) };
}

const rest = { speed: 0, stride: 0, crouch: 0, pitch: 0, airborne: false, kick: 0 };
const at = (object: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
const posed = (pose: Partial<typeof rest> = {}) => {
  const rig = instantiateCharacter(asset(), "ct");
  poseCharacter(rig, { ...rest, ...pose });
  rig.root.updateMatrixWorld(true);
  return rig;
};

describe("avatar movido por osso", () => {
  it("de pé deixa cada junta onde o arquivo a mediu", () => {
    const rig = posed();
    for (const joint of CHARACTER_JOINTS) {
      const wanted = new THREE.Vector3(...BONES[JOINTS[joint]].at).multiplyScalar(0.01);
      expect(at(rig.bones[joint]).distanceTo(wanted), `junta ${joint}`).toBeLessThan(1e-3);
    }
  });

  it("mantém o corpo inteiro na altura de gente em qualquer pose", () => {
    for (const pose of [rest, { ...rest, speed: 3, stride: 1.9 }, { ...rest, speed: 5, stride: 4.4 },
      { ...rest, crouch: 1 }, { ...rest, airborne: true }, { ...rest, pitch: 0.8, kick: 1 }]) {
      const rig = posed(pose);
      const head = at(rig.bones.head);
      // Agachado de verdade a cabeça desce perto de 1 m (o resto até a hitbox é compressão no FpsScene).
      expect(head.y, "cabeça").toBeGreaterThan(pose.crouch ? 0.9 : 1.2);
      expect(head.y, "cabeça").toBeLessThan(1.7);
      expect(Math.hypot(head.x, head.z), "cabeça fora do eixo").toBeLessThan(0.3);
      for (const joint of CHARACTER_JOINTS) {
        expect(at(rig.bones[joint]).distanceTo(at(rig.bones.hips)), `junta ${joint}`).toBeLessThan(0.8);
      }
    }
  });

  it("planta os pés no chão enquanto anda, sem afundar o quadril", () => {
    for (const stride of [0, 0.7, 1.6, 2.4, 3.1, 4.2, 5.5]) {
      const rig = posed({ speed: 3, stride });
      const feet = [at(rig.root.getObjectByName("footL")!).y, at(rig.root.getObjectByName("footR")!).y];
      expect(Math.min(...feet), `passada ${stride}`).toBeLessThan(0.03);
      expect(Math.max(...feet), `passada ${stride}`).toBeLessThan(0.2);
      expect(at(rig.bones.hips).y, `passada ${stride}`).toBeGreaterThan(0.92);
    }
  });

  it("entrega a arma na mão, sem o giro nem a escala do osso", () => {
    const rig = posed();
    expect(at(rig.hand).distanceTo(new THREE.Vector3(...RIGHT_HAND))).toBeLessThan(1e-3);
    const scale = new THREE.Vector3().setFromMatrixScale(rig.hand.matrixWorld);
    expect(Math.abs(scale.x - 1)).toBeLessThan(1e-3);
    const turn = rig.hand.getWorldQuaternion(new THREE.Quaternion());
    expect(turn.angleTo(new THREE.Quaternion())).toBeLessThan(1e-3);
  });

  it("vira a cabeça para onde a pessoa mira, aconteça o que acontecer com o tronco", () => {
    const olhar = (pitch: number, crouch: number) => {
      const rig = posed({ pitch, crouch });
      return new THREE.Vector3(0, 0, -1)
        .applyQuaternion(rig.bones.head.getWorldQuaternion(new THREE.Quaternion()))
        .applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(
          new THREE.Matrix4().makeRotationX(0)).invert());
    };
    // Mais pitch, mais a cabeça sobe — e agachar não muda isso.
    const reto = olhar(0, 0), alto = olhar(0.8, 0), altoAgachado = olhar(0.8, 1);
    expect(alto.y).toBeGreaterThan(reto.y + 0.3);
    expect(Math.abs(alto.y - altoAgachado.y)).toBeLessThan(1e-3);
  });
});
