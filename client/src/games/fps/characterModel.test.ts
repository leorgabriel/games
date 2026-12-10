import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CHARACTER_PARTS, instantiateCharacter, poseCharacter, type CharacterAsset, type CharacterPart } from "./characterModel";

/**
 * Medidas de um soldado de verdade (as do ct.glb), em metros absolutos a partir do chão. O
 * conversor grava cada peça em volta do seu pivô, e aqui a hierarquia tem de recolocá-la
 * exatamente nele: peça pendurada em outra sem descontar o pivô de quem a segura soma as
 * duas alturas e some do corpo — foi o que pôs a cabeça a dois metros e meio.
 */
const PIVOTS: Record<CharacterPart, [number, number, number]> = {
  torso: [-0.029, 0.974, 0.122],
  head: [-0.029, 1.54, 0.167],
  armL: [-0.212, 1.484, 0.184],
  armR: [0.155, 1.484, 0.184],
  legL: [-0.122, 0.974, 0.122],
  legR: [0.064, 0.974, 0.122],
  shinL: [-0.113, 0.526, 0.13],
  shinR: [0.056, 0.526, 0.13],
};

function asset(): CharacterAsset {
  const template = new THREE.Group();
  for (const part of CHARACTER_PARTS) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial());
    mesh.name = `${part}__pele`;
    template.add(mesh);
  }
  return {
    template,
    rightHand: new THREE.Vector3(0.15, 1.25, -0.1),
    pivots: Object.fromEntries(CHARACTER_PARTS.map((part) =>
      [part, new THREE.Vector3(...PIVOTS[part])])) as CharacterAsset["pivots"],
  };
}

const rest = { speed: 0, stride: 0, crouch: 0, pitch: 0, airborne: false, kick: 0 };
const at = (object: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);

describe("avatar montado em peças", () => {
  it("põe cada junta exatamente no pivô que o arquivo mediu", () => {
    const rig = instantiateCharacter(asset(), "ct");
    poseCharacter(rig, rest);
    rig.root.updateMatrixWorld(true);
    for (const part of CHARACTER_PARTS) {
      const wanted = new THREE.Vector3(...PIVOTS[part]);
      expect(at(rig.parts[part]).distanceTo(wanted), `junta ${part}`).toBeLessThan(1e-6);
    }
  });

  it("mantém o corpo inteiro na altura de gente, de pé e andando", () => {
    const rig = instantiateCharacter(asset(), "ct");
    for (const pose of [rest, { ...rest, speed: 3, stride: 1.9 }, { ...rest, crouch: 1 }, { ...rest, airborne: true }]) {
      poseCharacter(rig, pose);
      rig.root.updateMatrixWorld(true);
      const head = at(rig.parts.head);
      expect(head.y, "cabeça").toBeGreaterThan(1.1);
      expect(head.y, "cabeça").toBeLessThan(1.75);
      // Nenhuma junta pode se afastar do tronco mais do que um corpo comporta.
      for (const part of CHARACTER_PARTS) {
        expect(at(rig.parts[part]).distanceTo(at(rig.parts.torso)), `junta ${part}`).toBeLessThan(0.8);
      }
    }
  });

  it("leva a mão direita junto com o braço direito", () => {
    const rig = instantiateCharacter(asset(), "ct");
    poseCharacter(rig, rest);
    rig.root.updateMatrixWorld(true);
    expect(at(rig.hand).distanceTo(new THREE.Vector3(0.15, 1.25, -0.1))).toBeLessThan(1e-6);
  });
});
