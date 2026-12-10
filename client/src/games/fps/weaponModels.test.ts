import { describe, expect, it } from "vitest";
import { gripPlacement } from "./weaponModels";
import { FPS_WEAPONS, type FpsWeaponId } from "../../../../games/fps/shared/weapons";

/**
 * O encaixe das mãos já saiu errado de três jeitos diferentes — a mão pendurada abaixo do
 * guarda-mão, o braço apontando para o lado errado e a palma virada para fora — e nenhum
 * deles aparece num teste de tipo nem trava o jogo. Estes testes prendem o que dá para
 * afirmar sem olhar: de que lado a palma olha e onde cada mão pega.
 */
const armas = Object.keys(FPS_WEAPONS).filter((id) => id !== "knife") as FpsWeaponId[];

describe("como as mãos seguram a arma", () => {
  it.each(armas)("a mão de apoio da %s segura por baixo, com a palma para cima", (id) => {
    const { left } = gripPlacement(id);
    expect(left).toBeDefined();
    // Palma para o céu: é o dorso que fica por baixo e a arma deitada na mão.
    expect(left!.palm.y).toBeGreaterThan(0.9);
  });

  it.each(armas)("a mão de apoio da %s abraça o cano, e a direita o cabo", (id) => {
    const { right, left } = gripPlacement(id);
    // A mão de apoio fica à frente (o cano aponta para -Z) e abraça no eixo do cano.
    expect(left!.at.z).toBeLessThan(right.at.z);
    expect(Math.abs(left!.along.z)).toBeGreaterThan(0.9);
    // A direita desce pelo cabo, que é um poste: o canal do punho é quase vertical.
    expect(right.along.y).toBeLessThan(-0.9);
  });

  it.each(armas)("as duas mãos da %s ficam a uma distância de braço uma da outra", (id) => {
    const { right, left } = gripPlacement(id);
    const vão = right.at.distanceTo(left!.at);
    expect(vão).toBeGreaterThan(0.2);
    expect(vão).toBeLessThan(0.6);
  });
});
