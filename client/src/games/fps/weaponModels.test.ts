import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { gripPlacement } from "./weaponModels";
import { FPS_WEAPONS, type FpsWeaponId } from "../../../../games/fps/shared/weapons";

/**
 * O encaixe das mãos já saiu errado de três jeitos diferentes — a mão pendurada abaixo do
 * guarda-mão, o braço esquerdo apontando para a direita e a palma virada para fora — e
 * nenhum deles aparece num teste de tipo nem trava o jogo. Estes testes prendem a pose pelo
 * que dá para afirmar sem olhar: de que lado a palma olha e para onde o braço sai.
 */
const armas = Object.keys(FPS_WEAPONS).filter((id) => id !== "knife") as FpsWeaponId[];

describe("como as mãos seguram a arma", () => {
  it.each(armas)("a mão de apoio da %s segura por baixo, com a palma para cima", (id) => {
    const { left } = gripPlacement(id);
    expect(left).toBeDefined();
    // Palma para o céu: é o dorso que fica por baixo e a arma deitada na mão.
    expect(left!.palm.y).toBeGreaterThan(0.9);
  });

  it.each(armas)("o braço esquerdo da %s sai para a esquerda e o direito para a direita", (id) => {
    const { right, left } = gripPlacement(id);
    // `out` é a direção em que o braço deixa o pulso: tem de apontar para o ombro daquele
    // lado. Quando o espelhamento da mão esquerda era aplicado duas vezes, este saía em +X.
    expect(left!.out.x).toBeLessThan(-0.5);
    expect(right.out.x).toBeGreaterThan(0.2);
    // E os dois para trás, na direção de quem segura, nunca à frente do corpo.
    expect(right.out.z).toBeGreaterThan(0);
  });

  it.each(armas)("as duas mãos da %s ficam a uma distância de braço uma da outra", (id) => {
    const { right, left } = gripPlacement(id);
    const vão = right.at.distanceTo(left!.at);
    expect(vão).toBeGreaterThan(0.2);
    expect(vão).toBeLessThan(0.6);
  });

  it("a mão direita gira junto com o cabo, que é inclinado para trás", () => {
    const { right } = gripPlacement("ak47");
    // O canal do punho desce pelo cabo: o eixo Y da mão posta tem de apontar para baixo.
    const canal = new THREE.Vector3(0, -1, 0).applyQuaternion(right.quaternion);
    expect(canal.y).toBeLessThan(-0.9);
  });
});
