import { describe, expect, it } from "vitest";
import { FPS_PHYSICS } from "./movement";
import { AIR_SPREAD_MULTIPLIER, inaccuracy, nextShotIndex, recoilAt, RECOIL_PATTERNS, spreadOffset } from "./recoil";
import { FPS_WEAPONS } from "./weapons";

const still = { speed: 0, grounded: true, crouched: false, shotIndex: 0 };

describe("recuo e precisão", () => {
  it("o primeiro tiro sai onde a mira está", () => {
    for (const id of Object.keys(RECOIL_PATTERNS) as (keyof typeof RECOIL_PATTERNS)[]) {
      expect(recoilAt(id, 0)).toEqual({ yaw: 0, pitch: 0 });
    }
  });

  it("o padrão é determinístico e sobe ao longo do pente", () => {
    expect(recoilAt("ak47", 7)).toEqual(recoilAt("ak47", 7));
    const subida = [0, 5, 10, 20, 29].map((index) => recoilAt("ak47", index).pitch);
    for (let i = 1; i < subida.length; i++) expect(subida[i]).toBeGreaterThan(subida[i - 1]);
    // O AK sobe bem mais que a M4, como no original.
    expect(recoilAt("ak47", 29).pitch).toBeGreaterThan(recoilAt("m4a1", 29).pitch);
  });

  it("o padrão do AK puxa para os lados depois de subir", () => {
    const lateral = Array.from({ length: 30 }, (_, index) => recoilAt("ak47", index).yaw);
    expect(Math.min(...lateral)).toBeLessThan(0);
    expect(Math.max(...lateral)).toBeGreaterThan(0);
  });

  it("não passa do fim da tabela", () => {
    const pattern = RECOIL_PATTERNS.ak47;
    expect(recoilAt("ak47", 500)).toEqual(recoilAt("ak47", pattern.length - 1));
  });

  it("o índice do spray zera depois do tempo de recuperação", () => {
    const weapon = FPS_WEAPONS.ak47;
    expect(nextShotIndex("ak47", { shotIndex: 0, lastShotAt: 0 }, 1000)).toBe(0);
    expect(nextShotIndex("ak47", { shotIndex: 4, lastShotAt: 1000 }, 1050)).toBe(5);
    expect(nextShotIndex("ak47", { shotIndex: 4, lastShotAt: 1000 }, 1000 + weapon.recoilRecoverMs + 1)).toBe(0);
  });

  it("andar e pular pioram a precisão; agachar parado melhora", () => {
    const parado = inaccuracy("ak47", still);
    const andando = inaccuracy("ak47", { ...still, speed: FPS_PHYSICS.maxSpeed });
    const agachado = inaccuracy("ak47", { ...still, crouched: true });
    const noAr = inaccuracy("ak47", { ...still, grounded: false });
    expect(andando).toBeGreaterThan(parado * 10);
    expect(agachado).toBeLessThan(parado);
    // No ar a precisão vira loteria, como no 1.6.
    expect(noAr).toBeGreaterThan(andando * (AIR_SPREAD_MULTIPLIER / 2));
  });

  it("o cone cresce a cada tiro do spray", () => {
    const primeiro = inaccuracy("ak47", still);
    const decimo = inaccuracy("ak47", { ...still, shotIndex: 10 });
    expect(decimo).toBeGreaterThan(primeiro);
  });

  it("a AWP parada é muito mais precisa que a MP5", () => {
    expect(inaccuracy("awp", still)).toBeLessThan(inaccuracy("shotgun", still));
  });

  it("o desvio é reproduzível e fica dentro do cone", () => {
    const cone = 0.05;
    const primeiro = spreadOffset("jogador", 3, 0, cone);
    expect(spreadOffset("jogador", 3, 0, cone)).toEqual(primeiro);
    expect(spreadOffset("outro", 3, 0, cone)).not.toEqual(primeiro);
    for (let shot = 0; shot < 40; shot++) {
      const offset = spreadOffset("jogador", shot, 0, cone);
      expect(Math.hypot(offset.yaw, offset.pitch)).toBeLessThanOrEqual(cone + 1e-9);
    }
    expect(spreadOffset("jogador", 0, 0, 0)).toEqual({ yaw: 0, pitch: 0 });
  });
});
