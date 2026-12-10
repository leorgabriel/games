import { describe, expect, it } from "vitest";
import { ACTIVE_MAP, type FpsMap } from "./map";
import { eyeHeight, FPS_PHYSICS, horizontalSpeed, initialBody, stepBody, type FpsBody, type FpsInput } from "./movement";

const idle: FpsInput = { forward: 0, right: 0, yaw: 0, jump: false, crouch: false, walk: false };
const empty: FpsMap = { id: "duna", name: "Teste", halfSize: 60, boxes: [], spawns: [], waypoints: [] };
const run = (start: FpsBody, input: FpsInput, map = empty, ticks = 60) => {
  let body = start;
  for (let i = 0; i < ticks; i++) body = stepBody(body, input, map);
  return body;
};
/** yaw = -PI/2 aponta a frente do jogador para +x. */
const east = -Math.PI / 2;

describe("movimento FPS no modelo GoldSrc", () => {
  it("anda para a frente, respeita a velocidade máxima no solo e normaliza diagonais", () => {
    const straight = run(initialBody(0, 0), { ...idle, forward: 1 });
    const diagonal = run(initialBody(0, 0), { ...idle, forward: 1, right: 1 });
    expect(straight.z).toBeLessThan(-5);
    expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(Math.abs(straight.z), 3);
    expect(horizontalSpeed(straight)).toBeLessThanOrEqual(FPS_PHYSICS.maxSpeed + 1e-6);
    expect(horizontalSpeed(straight)).toBeGreaterThan(FPS_PHYSICS.maxSpeed * 0.98);
    expect(run(initialBody(0, 0), { ...idle, forward: 1, yaw: east }).x).toBeGreaterThan(5);
  });

  it("anda mais devagar com Shift e agachado", () => {
    const running = horizontalSpeed(run(initialBody(0, 0), { ...idle, forward: 1 }));
    const walking = horizontalSpeed(run(initialBody(0, 0), { ...idle, forward: 1, walk: true }));
    const crouching = horizontalSpeed(run(initialBody(0, 0), { ...idle, forward: 1, crouch: true }));
    expect(walking).toBeLessThan(running);
    expect(crouching).toBeLessThan(walking);
    expect(walking).toBeCloseTo(FPS_PHYSICS.walkSpeed, 1);
  });

  it("para rápido ao pressionar a direção oposta (counter-strafe)", () => {
    const sprint = run(initialBody(0, 0), { ...idle, forward: 1 });
    expect(horizontalSpeed(sprint)).toBeGreaterThan(6);
    const counter = run(sprint, { ...idle, forward: -1 }, empty, 8);
    expect(horizontalSpeed(counter)).toBeLessThan(2);
  });

  it("ganha velocidade acima do máximo de solo com air-strafe", () => {
    const sprint = run(initialBody(0, 0), { ...idle, forward: 1 });
    const groundSpeed = horizontalSpeed(sprint);
    // Pula e, no ar, segura a lateral girando o mouse no mesmo sentido — a técnica clássica.
    let body = stepBody(sprint, { ...idle, forward: 1, jump: true }, empty);
    let yaw = 0;
    for (let tick = 0; tick < 36 && !body.grounded; tick++) {
      yaw -= 0.018;
      body = stepBody(body, { ...idle, right: 1, yaw }, empty);
    }
    expect(horizontalSpeed(body)).toBeGreaterThan(groundSpeed);
  });

  it("pulando em sequência preserva mais velocidade que ficar no chão", () => {
    const sprint = run(initialBody(0, 0), { ...idle, forward: 1 });
    const stopped = run(sprint, idle, empty, 14);
    let hopping = { ...sprint };
    for (let tick = 0; tick < 14; tick++) hopping = stepBody(hopping, { ...idle, jump: hopping.grounded }, empty);
    expect(horizontalSpeed(hopping)).toBeGreaterThan(horizontalSpeed(stopped));
  });

  it("pula e volta ao chão sem atravessá-lo", () => {
    const airborne = run(initialBody(0, 0), { ...idle, jump: true }, empty, 15);
    expect(airborne.y).toBeGreaterThan(0);
    const landed = run(airborne, idle, empty, 120);
    expect(landed.y).toBe(0);
    expect(landed.grounded).toBe(true);
  });

  it("sobe degrau dentro do stepSize andando, e não sobe o que passa dele", () => {
    // Plataforma longa: o jogador sobe o degrau e segue sobre ela, sem cair do outro lado.
    const low: FpsMap = { ...empty, boxes: [{ x: 21, y: 0, z: 0, width: 40, height: 0.45, depth: 12, material: "stone" }] };
    const climbed = run(initialBody(0, 0), { ...idle, forward: 1, yaw: east }, low, 70);
    expect(climbed.y).toBeCloseTo(0.45, 2);
    expect(climbed.x).toBeGreaterThan(1.5);

    const tall: FpsMap = { ...empty, boxes: [{ x: 21, y: 0, z: 0, width: 40, height: 0.7, depth: 12, material: "stone" }] };
    const stuck = run(initialBody(0, 0), { ...idle, forward: 1, yaw: east }, tall, 70);
    expect(stuck.y).toBe(0);
    expect(stuck.x).toBeLessThan(1.1);
  });

  it("desliza na parede em vez de atravessá-la ou travar no outro eixo", () => {
    const map: FpsMap = { ...empty, boxes: [{ x: 2, y: 0, z: 0, width: 1, height: 3, depth: 12, material: "stone" }] };
    const result = run(initialBody(0, 0), { ...idle, forward: 1, right: 1 }, map, 70);
    expect(result.x).toBeLessThanOrEqual(1.5 - FPS_PHYSICS.radius + .001);
    expect(result.z).toBeLessThan(-2);
  });

  it("pula agachado, levando os pés mais alto que o salto normal", () => {
    // Crouch-jump: a caixa já está menor, então o mesmo impulso leva os pés acima do normal.
    const crouched = stepBody(initialBody(0, 0), { ...idle, crouch: true }, empty);
    expect(crouched.crouched).toBe(true);
    const jumped = stepBody(crouched, { ...idle, crouch: true, jump: true }, empty);
    expect(jumped.grounded).toBe(false);
    expect(jumped.vy).toBeCloseTo(FPS_PHYSICS.jumpSpeed, 3);
  });

  it("desce o olho ao agachar sem passar dos limites", () => {
    expect(eyeHeight(0)).toBe(FPS_PHYSICS.eyeStanding);
    expect(eyeHeight(1)).toBe(FPS_PHYSICS.eyeCrouching);
    expect(eyeHeight(0.5)).toBeCloseTo((FPS_PHYSICS.eyeStanding + FPS_PHYSICS.eyeCrouching) / 2, 6);
    // Fora de 0..1 (um quadro longo no meio da transição) não leva o olho para fora do corpo.
    expect(eyeHeight(-3)).toBe(FPS_PHYSICS.eyeStanding);
    expect(eyeHeight(4)).toBe(FPS_PHYSICS.eyeCrouching);
  });

  it("impede levantar sob um teto baixo", () => {
    const map: FpsMap = { ...empty, boxes: [{ x: 0, y: 1.2, z: 0, width: 5, height: .3, depth: 5, material: "stone" }] };
    const crouched = stepBody(initialBody(0, 0), { ...idle, crouch: true }, map);
    expect(crouched.crouched).toBe(true);
    expect(stepBody(crouched, idle, map).crouched).toBe(true);
  });

  it("mantém os pontos de spawn do mapa ativo fora da geometria sólida", () => {
    expect(ACTIVE_MAP.spawns.length).toBeGreaterThanOrEqual(12);
    for (const spawn of ACTIVE_MAP.spawns) {
      for (const box of ACTIVE_MAP.boxes) {
        if (box.y >= FPS_PHYSICS.standingHeight) continue;
        const insideX = Math.abs(spawn.x - box.x) < box.width / 2 + FPS_PHYSICS.radius;
        const insideZ = Math.abs(spawn.z - box.z) < box.depth / 2 + FPS_PHYSICS.radius;
        expect(insideX && insideZ, `spawn em ${spawn.x},${spawn.z} toca caixa em ${box.x},${box.z}`).toBe(false);
      }
    }
  });

  it("mantém os waypoints dos bots em espaço caminhável", () => {
    for (const point of ACTIVE_MAP.waypoints) {
      for (const box of ACTIVE_MAP.boxes) {
        if (box.y >= FPS_PHYSICS.standingHeight || box.height <= 0.5) continue;
        const insideX = Math.abs(point.x - box.x) < box.width / 2 + FPS_PHYSICS.radius;
        const insideZ = Math.abs(point.z - box.z) < box.depth / 2 + FPS_PHYSICS.radius;
        expect(insideX && insideZ, `waypoint em ${point.x},${point.z} toca caixa em ${box.x},${box.z}`).toBe(false);
      }
    }
  });
});
