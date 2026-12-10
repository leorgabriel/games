import { describe, expect, it } from "vitest";
import { initialBody, stepBody, type FpsBody, type FpsInput } from "../movement.js";
import { fpsMaps } from "../map.js";

const idle: FpsInput = { forward: 0, right: 0, yaw: 0, jump: false, crouch: false, walk: false };

/** Anda em linha reta até o ponto, como um bot, e diz se chegou. */
function walkTo(start: FpsBody, target: { x: number; y?: number; z: number }, seconds = 20): FpsBody | null {
  let body = start;
  for (let tick = 0; tick < seconds * 60; tick++) {
    const dx = target.x - body.x, dz = target.z - body.z;
    if (Math.hypot(dx, dz) < .5 && Math.abs(body.y - (target.y ?? 0)) < .6) return body;
    body = stepBody(body, { ...idle, forward: 1, yaw: Math.atan2(-dx, -dz) }, miranteMap);
  }
  return null;
}

const miranteMap = fpsMaps.mirante;

describe("mapa Mirante", () => {
  it("tem pontos de surgimento dos dois times, com piso sob os pés", () => {
    expect(miranteMap.spawns.filter((spawn) => spawn.team === "ct")).toHaveLength(7);
    expect(miranteMap.spawns.filter((spawn) => spawn.team === "tr")).toHaveLength(7);
    for (const spawn of miranteMap.spawns) {
      let body = initialBody(spawn.x, spawn.z, spawn.y);
      for (let tick = 0; tick < 60; tick++) body = stepBody(body, idle, miranteMap);
      expect(body.grounded).toBe(true);
      expect(Math.abs(body.y - (spawn.y ?? 0))).toBeLessThan(.05);
    }
  });

  it("a rota dos bots pode ser percorrida andando, nos dois sentidos", () => {
    const route = miranteMap.waypoints;
    for (const direction of [1, -1]) {
      let body = initialBody(route[0].x, route[0].z, route[0].y);
      for (let step = 1; step <= route.length; step++) {
        const target = route[((step * direction) % route.length + route.length) % route.length];
        const arrived = walkTo(body, target);
        expect(arrived, `trecho até (${target.x}, ${target.z}) no sentido ${direction}`).not.toBeNull();
        body = arrived!;
      }
    }
  });

  it("as paredes invisíveis seguram o jogador dentro do mapa", () => {
    const spawn = miranteMap.spawns[0];
    let body = initialBody(spawn.x, spawn.z, spawn.y);
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      for (let tick = 0; tick < 60 * 20; tick++) body = stepBody(body, { ...idle, forward: 1, yaw, jump: tick % 40 === 0 }, miranteMap);
      expect(Math.abs(body.x)).toBeLessThan(miranteMap.halfSize);
      expect(Math.abs(body.z)).toBeLessThan(miranteMap.halfSize);
    }
  });
});
