import { describe, expect, it } from "vitest";
import { HIT_MULTIPLIERS } from "./hitboxes";
import { applyArmor, FPS_ARMOR, FPS_WEAPONS, type FpsWeaponId } from "./weapons";

/** Dano que chega à vida num alvo com kevlar e capacete completos. */
const toHealth = (id: FpsWeaponId, region: keyof typeof HIT_MULTIPLIERS, armor = FPS_ARMOR.full, helmet = true) => {
  const weapon = FPS_WEAPONS[id];
  return applyArmor(weapon.damage * HIT_MULTIPLIERS[region], weapon, armor, helmet, region === "head").health;
};

describe("kevlar e capacete", () => {
  it("a AK mata de um tiro na cabeça mesmo com capacete; a M4 não", () => {
    expect(toHealth("ak47", "head")).toBeGreaterThanOrEqual(100);
    expect(toHealth("m4a1", "head")).toBeLessThan(100);
    // Um bago só da escopeta não mata; a carga inteira de perto, sim.
    expect(toHealth("shotgun", "head")).toBeLessThan(100);
    expect(toHealth("shotgun", "chest") * 9).toBeGreaterThanOrEqual(100);
  });

  it("sem capacete, qualquer tiro na cabeça é letal", () => {
    for (const id of ["ak47", "m4a1", "awp"] as FpsWeaponId[]) {
      expect(toHealth(id, "head", FPS_ARMOR.full, false)).toBeGreaterThanOrEqual(100);
    }
  });

  it("a AWP mata de um tiro no tronco mesmo com kevlar", () => {
    expect(toHealth("awp", "chest")).toBeGreaterThanOrEqual(100);
    expect(toHealth("awp", "leg")).toBeLessThan(100);
  });

  it("o kevlar reduz o dano no corpo e se desgasta", () => {
    const weapon = FPS_WEAPONS.ak47;
    const comArmadura = applyArmor(weapon.damage, weapon, FPS_ARMOR.full, true, false);
    const semArmadura = applyArmor(weapon.damage, weapon, 0, true, false);
    expect(comArmadura.health).toBeLessThan(semArmadura.health);
    expect(semArmadura.health).toBe(weapon.damage);
    expect(comArmadura.armor).toBeGreaterThan(0);
  });

  it("a armadura nunca absorve mais do que tem, e o resto vai para a vida", () => {
    const weapon = FPS_WEAPONS.awp;
    const restando = applyArmor(weapon.damage, weapon, 1, true, false);
    expect(restando.armor).toBeLessThanOrEqual(1);
    expect(restando.health).toBeGreaterThan(weapon.damage * (weapon.armorRatio / 2));
    expect(restando.health).toBeLessThanOrEqual(weapon.damage);
  });

  it("abdômen dói mais que peito, e perna menos", () => {
    expect(toHealth("ak47", "stomach")).toBeGreaterThan(toHealth("ak47", "chest"));
    expect(toHealth("ak47", "leg")).toBeLessThan(toHealth("ak47", "chest"));
  });

  it("quantos tiros de AK no peito são necessários com e sem kevlar", () => {
    const porTiro = toHealth("ak47", "chest");
    const semKevlar = applyArmor(FPS_WEAPONS.ak47.damage, FPS_WEAPONS.ak47, 0, true, false).health;
    expect(Math.ceil(100 / porTiro)).toBe(4);
    expect(Math.ceil(100 / semKevlar)).toBe(3);
  });
});
