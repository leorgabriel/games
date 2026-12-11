import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { instantiateArms, type ArmsAsset, type ArmSide } from "./armModel";

/**
 * Um braço de mentira com as medidas do de verdade, em centímetros sob uma raiz encolhida —
 * é assim que o arquivo vem, com a conversão de unidade no nó de cima. O vão do punho fica
 * 12 cm à frente do pulso, como no modelo.
 *
 * O que estes testes prendem é a conta de escala: o ponto do vão vem do arquivo no tamanho
 * original, e se ele não crescer junto com o braço a mão fica deslocada da arma — erro que
 * não aparece na tipagem, não quebra nada e só se vê olhando a tela de perto.
 */
const ARM = {
  Reference: { at: [0, 0, 0] },
  RightArm: { at: [20, 140, 0], parent: "Reference" },
  RightForeArm_: { at: [48, 140, 0], parent: "RightArm" },
  RightForearmRoll: { at: [62, 140, 0], parent: "RightForeArm_" },
  RightHand: { at: [78, 140, 0], parent: "RightForearmRoll" },
  LeftArm: { at: [-20, 140, 0], parent: "Reference" },
  LeftForeArm_: { at: [-48, 140, 0], parent: "LeftArm" },
  LeftForearmRoll: { at: [-62, 140, 0], parent: "LeftForeArm_" },
  LeftHand: { at: [-78, 140, 0], parent: "LeftForearmRoll" },
} as Record<string, { at: [number, number, number]; parent?: string }>;

const hand = (side: "Right" | "Left", sign: number) => ({
  bone: `${side}Hand`,
  // 12 cm adiante do pulso e 2 cm abaixo: o vão entre a palma e os dedos fechados.
  channel: [sign * 0.9, 1.38, 0] as [number, number, number],
  along: [0, 0, 1] as [number, number, number],
  palm: [0, -1, 0] as [number, number, number],
  wrist: [sign * 0.78, 1.4, 0] as [number, number, number],
  shoulder: [sign * 0.2, 1.4, 0] as [number, number, number],
  elbow: [sign * 0.48, 1.4, 0] as [number, number, number],
  radius: 0.011,
});

function asset(): ArmsAsset {
  const scene = new THREE.Object3D();
  const unit = new THREE.Bone();
  unit.scale.setScalar(0.01); // centímetro -> metro, como no arquivo
  scene.add(unit);
  const made = new Map<string, THREE.Bone>();
  for (const name of Object.keys(ARM)) {
    const bone = new THREE.Bone();
    bone.name = name;
    made.set(name, bone);
  }
  for (const [name, spec] of Object.entries(ARM)) {
    const bone = made.get(name)!;
    (spec.parent ? made.get(spec.parent)! : unit).add(bone);
    scene.updateMatrixWorld(true);
    bone.position.copy(bone.parent!.worldToLocal(new THREE.Vector3(...spec.at).multiplyScalar(0.01)));
    scene.updateMatrixWorld(true);
  }
  return { scene, hands: { right: hand("Right", 1), left: hand("Left", -1) } };
}

/** Onde o vão do punho caiu depois de posar: o ponto do arquivo levado pela mão. */
function gripAt(side: ArmSide, scale: number, target: { at: THREE.Vector3; along: THREE.Vector3; palm: THREE.Vector3 }) {
  const source = asset();
  const rig = instantiateArms(source, "ct", scale);
  rig.root.updateMatrixWorld(true);
  const bone = rig.root.getObjectByName(source.hands[side].bone)!;
  // O vão no espaço do osso, com a raiz ainda na origem — e crescido junto com o braço.
  const local = new THREE.Vector3(...source.hands[side].channel).multiplyScalar(scale)
    .applyMatrix4(bone.matrixWorld.clone().invert());
  rig.root.position.set(0, 0, 0.4);
  rig.root.updateMatrixWorld(true);
  rig.reach(side, target);
  rig.root.updateMatrixWorld(true);
  return local.applyMatrix4(bone.matrixWorld);
}

const target = () => ({
  at: new THREE.Vector3(0, 0, -0.33),
  along: new THREE.Vector3(0, 0, 1),
  palm: new THREE.Vector3(0, 1, 0),
});

describe("braço levado ao agarre", () => {
  it("põe o vão do punho no ponto agarrado, em qualquer tamanho de braço", () => {
    for (const scale of [1, 1.2, 1.35, 0.9]) {
      for (const side of ["right", "left"] as const) {
        const where = gripAt(side, scale, target());
        expect(where.distanceTo(target().at), `${side} em escala ${scale}`).toBeLessThan(2e-3);
      }
    }
  });

  it("encaixa igual com a arma presa à câmera, para qualquer lado que se olhe", () => {
    for (const yaw of [0, Math.PI / 2, Math.PI, -2.4]) {
      const source = asset();
      const rig = instantiateArms(source, "tr", 1);
      rig.root.updateMatrixWorld(true);
      const bone = rig.root.getObjectByName(source.hands.left.bone)!;
      const local = new THREE.Vector3(...source.hands.left.channel).applyMatrix4(bone.matrixWorld.clone().invert());
      const camera = new THREE.Object3D();
      camera.rotation.y = yaw;
      const weapon = new THREE.Group();
      weapon.position.set(0.18, -0.18, -0.4);
      camera.add(weapon);
      rig.root.position.set(0, 0, 0.4);
      weapon.add(rig.root);
      rig.reach("left", target());
      camera.updateMatrixWorld(true);
      const where = weapon.worldToLocal(local.applyMatrix4(bone.matrixWorld));
      expect(where.distanceTo(target().at), `olhando a ${yaw}`).toBeLessThan(2e-3);
    }
  });

  it("deixa o ombro atrás da mão, e não dentro da arma", () => {
    const source = asset();
    const rig = instantiateArms(source, "ct", 1);
    rig.root.position.set(0, 0, 0.4);
    rig.reach("left", target());
    expect(rig.shoulder("left").z).toBeGreaterThan(target().at.z + 0.2);
  });

  it("mostra só os braços pedidos", () => {
    const source = asset();
    const malha = (name: string) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial());
      mesh.name = name;
      source.scene.add(mesh);
    };
    malha("arms__skin__right");
    malha("arms__skin__left");
    const rig = instantiateArms(source, "ct", 1, ["left"]);
    expect(rig.root.getObjectByName("arms__skin__left")!.visible).toBe(true);
    expect(rig.root.getObjectByName("arms__skin__right")!.visible).toBe(false);
  });
});
