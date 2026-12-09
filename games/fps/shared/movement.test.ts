import { describe, expect, it } from "vitest";
import { patioMap, type FpsMap } from "./map";
import { FPS_PHYSICS, initialBody, stepBody, type FpsInput } from "./movement";

const idle: FpsInput = { forward: 0, right: 0, yaw: 0, jump: false, crouch: false, walk: false };
const empty: FpsMap = { id: "patio", name: "Teste", halfSize: 30, boxes: [], spawns: [], waypoints: [] };
const run = (start: ReturnType<typeof initialBody>, input: FpsInput, map = empty, ticks = 60) => {
  let body = start;
  for (let i = 0; i < ticks; i++) body = stepBody(body, input, map);
  return body;
};

describe("movimento FPS compartilhado", () => {
  it("anda para a frente, limita a velocidade e normaliza diagonais", () => {
    const straight = run(initialBody(0, 0), { ...idle, forward: 1 });
    const diagonal = run(initialBody(0, 0), { ...idle, forward: 1, right: 1 });
    expect(straight.z).toBeLessThan(-5);
    expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(Math.abs(straight.z), 4);
    expect(Math.hypot(straight.vx, straight.vz)).toBeLessThanOrEqual(FPS_PHYSICS.runSpeed);
    const facingRight = run(initialBody(0, 0), { ...idle, forward: 1, yaw: -Math.PI / 2 });
    expect(facingRight.x).toBeGreaterThan(5);
  });

  it("pula e volta ao chão sem atravessá-lo", () => {
    const airborne = run(initialBody(0, 0), { ...idle, jump: true }, empty, 15);
    expect(airborne.y).toBeGreaterThan(0);
    const landed = run(airborne, idle, empty, 90);
    expect(landed.y).toBe(0);
    expect(landed.grounded).toBe(true);
  });

  it("desliza na parede em vez de atravessá-la ou travar no outro eixo", () => {
    const map: FpsMap = { ...empty, boxes: [{ x: 2, y: 0, z: 0, width: 1, height: 3, depth: 12, material: "stone" }] };
    const result = run(initialBody(0, 0), { ...idle, forward: 1, right: 1 }, map, 70);
    expect(result.x).toBeLessThanOrEqual(1.5 - FPS_PHYSICS.radius + .001);
    expect(result.z).toBeLessThan(-2);
  });

  it("agacha mais devagar e impede levantar sob um teto baixo", () => {
    const map: FpsMap = { ...empty, boxes: [{ x: 0, y: 1.2, z: 0, width: 5, height: .3, depth: 5, material: "stone" }] };
    const crouched = stepBody(initialBody(0, 0), { ...idle, crouch: true }, map);
    expect(crouched.crouched).toBe(true);
    expect(stepBody(crouched, idle, map).crouched).toBe(true);
    expect(run(initialBody(0, 0), { ...idle, forward: 1, crouch: true }).z).toBeGreaterThan(run(initialBody(0, 0), { ...idle, forward: 1 }).z);
  });

  it("mantém os 12 pontos de spawn fora da geometria sólida", () => {
    expect(patioMap.spawns.length).toBeGreaterThanOrEqual(12);
    for (const spawn of patioMap.spawns) {
      for (const box of patioMap.boxes) {
        const insideX = Math.abs(spawn.x - box.x) < box.width / 2 + FPS_PHYSICS.radius;
        const insideZ = Math.abs(spawn.z - box.z) < box.depth / 2 + FPS_PHYSICS.radius;
        expect(insideX && insideZ, `spawn em ${spawn.x},${spawn.z} toca caixa em ${box.x},${box.z}`).toBe(false);
      }
    }
  });
});
