import { describe, expect, it } from "vitest";
import { FPS_PHYSICS, stepBody } from "../shared/movement";
import type { FpsInputPacket, FpsPlayer } from "../shared/types";
import { advanceFpsWorld, combatAction, createFpsWorld, FPS_MAX_CATCHUP, FPS_STARVE_GRACE, fpsSnapshot, queueFpsInput, resetFpsActorInput, takeFpsEvents } from "./fps-world";

const players = (count: number): FpsPlayer[] => Array.from({ length: count }, (_, index) => ({ id: `id-${index}`, token: `secret-${index}`, name: `Jogador ${index}`,
  ready: true, connected: true, color: "#ffffff", team: index % 2 ? "tr" as const : "ct" as const }));
const packet = (seq: number): FpsInputPacket => ({ seq, input: { forward: 1, right: 0, yaw: 0, jump: false, crouch: false, walk: false }, pitch: 0 });

describe("mundo FPS autoritativo", () => {
  it("simula controles e confirma a sequência sem aceitar posição enviada pelo cliente", () => {
    const group = players(2); const world = createFpsWorld(group);
    const actor = world.actors.get(group[0].id)!; const before = { ...actor.body };
    expect(queueFpsInput(actor, { ...packet(1), x: 9999, z: 9999 })).toBe(true);
    advanceFpsWorld(world, group);
    expect(actor.body.z).toBeLessThan(before.z);
    expect(actor.body.x).toBe(before.x);
    expect(actor.lastSeq).toBe(1);
    const snapshot = fpsSnapshot(world, group, group[0].id)!;
    expect(snapshot.self.lastSeq).toBe(1);
    expect(snapshot.players).toHaveLength(2);
    expect(JSON.stringify(snapshot)).not.toContain("secret-");
  });

  it("rejeita entrada absurda, repetida e rajadas acima do limite", () => {
    const actor = createFpsWorld(players(1)).actors.get("id-0")!;
    expect(queueFpsInput(actor, { ...packet(1), input: { ...packet(1).input, forward: 100 } }, 1000)).toBe(false);
    expect(queueFpsInput(actor, { ...packet(1), input: { ...packet(1).input, yaw: Infinity } }, 1000)).toBe(false);
    expect(queueFpsInput(actor, packet(1), 1000)).toBe(true);
    expect(queueFpsInput(actor, packet(1), 1000)).toBe(false);
    for (let seq = 2; seq <= 60; seq++) queueFpsInput(actor, packet(seq), 1000);
    expect(actor.queue.length).toBe(60);
    expect(queueFpsInput(actor, packet(61), 1000)).toBe(false);
  });

  it("processa várias entradas atrasadas num tick, até o limite de recuperação", () => {
    const group = players(1); const world = createFpsWorld(group);
    const actor = world.actors.get("id-0")!;
    const reference = createFpsWorld(group).actors.get("id-0")!;
    reference.body = { ...actor.body };
    for (let seq = 1; seq <= 12; seq++) queueFpsInput(actor, packet(seq), 1000);
    advanceFpsWorld(world, group, 1000);
    // Um tick consome FPS_MAX_CATCHUP (8) entradas, cada uma um passo da física, como o cliente previu.
    expect(actor.lastSeq).toBe(FPS_MAX_CATCHUP);
    let body = reference.body;
    for (let i = 0; i < FPS_MAX_CATCHUP; i++) body = stepBody(body, packet(i + 1).input, world.map);
    expect(actor.body).toEqual(body);
    advanceFpsWorld(world, group, 1017);
    expect(actor.lastSeq).toBe(12);
    expect(actor.queue).toHaveLength(0);
  });

  it("sem entradas o corpo continua caindo e não fica flutuando", () => {
    const group = players(1); const world = createFpsWorld(group);
    const actor = world.actors.get("id-0")!;
    actor.body.y = 4; actor.body.grounded = false; actor.body.vy = 0;
    // A tolerância cobre a variação normal da rede (um tick vem vazio, o outro com duas)...
    for (let tick = 0; tick < FPS_STARVE_GRACE; tick++) advanceFpsWorld(world, group, 1000 + tick * 17);
    expect(actor.body.y).toBe(4);
    // ...mas, passada ela, a gravidade volta a valer até o chão.
    for (let tick = 0; tick < 120; tick++) advanceFpsWorld(world, group, 2000 + tick * 17);
    expect(actor.body.y).toBe(0);
    expect(actor.body.grounded).toBe(true);
  });

  it("sem entradas repete a última sem o pulo, por pouco tempo", () => {
    const group = players(1); const world = createFpsWorld(group);
    const actor = world.actors.get("id-0")!;
    queueFpsInput(actor, { ...packet(1), input: { ...packet(1).input, jump: true } }, 1000);
    advanceFpsWorld(world, group, 1000);
    for (let tick = 0; tick < 200; tick++) advanceFpsWorld(world, group, 1017 + tick * 17);
    // Pulou uma vez só (a entrada repetida não pula de novo) e parou de andar depois do limite.
    expect(actor.body.grounded).toBe(true);
    expect(Math.hypot(actor.body.vx, actor.body.vz)).toBe(0);
  });

  it("jogador desconectado ou morto também sofre gravidade", () => {
    const group = players(2); group[1].connected = false;
    const world = createFpsWorld(group);
    const offline = world.actors.get("id-1")!;
    const dead = world.actors.get("id-0")!;
    for (const actor of [offline, dead]) { actor.body.y = 3; actor.body.grounded = false; }
    dead.alive = false;
    advanceFpsWorld(world, group, 1000);
    expect(offline.body.y).toBeLessThan(3);
    expect(dead.body.y).toBeLessThan(3);
    // Entrada de quem está morto nem entra na fila.
    expect(queueFpsInput(dead, packet(1), 1000)).toBe(false);
  });

  it("reconexão zera as sequências da sessão (tiro e troca de arma)", () => {
    const group = players(2); const world = createFpsWorld(group);
    const actor = world.actors.get("id-0")!;
    expect(combatAction(world, group, "id-0", { type: "fire", seq: 40, yaw: 0, pitch: 0 }, 1000)).toBe(true);
    // A página recarregou: o cliente recomeça do 1, que antes seria recusado para sempre.
    expect(combatAction(world, group, "id-0", { type: "fire", seq: 1, yaw: 0, pitch: 0 }, 2000)).toBe(false);
    resetFpsActorInput(actor);
    expect(actor.lastCombatSeq).toBe(0);
    expect(combatAction(world, group, "id-0", { type: "fire", seq: 1, yaw: 0, pitch: 0 }, 3000)).toBe(true);
    expect(fpsSnapshot(world, group, "id-0", 3000)!.combat.fireAck).toBe(1);
  });

  it("snapshot leva a fila de eventos e o roster só quando pedido", () => {
    const group = players(2); const world = createFpsWorld(group);
    combatAction(world, group, "id-0", { type: "fire", seq: 1, yaw: 0, pitch: 0 }, 1000);
    const full = fpsSnapshot(world, group, "id-1", 1000)!;
    expect(full.events.map((event) => event.type)).toContain("shot");
    expect(full.roster?.map((entry) => entry.name)).toEqual(["Jogador 0", "Jogador 1"]);
    expect(full.players[0]).toHaveProperty("grounded", true);
    expect(full.players[0]).not.toHaveProperty("name");
    const lean = fpsSnapshot(world, group, "id-1", 1000, { roster: null, events: takeFpsEvents(world) })!;
    expect(lean.roster).toBeUndefined();
    expect(world.events).toHaveLength(0);
  });

  it("mantém dez jogadores em posições válidas após sessenta atualizações", () => {
    const group = players(10); const world = createFpsWorld(group);
    for (let seq = 1; seq <= 60; seq++) {
      for (const player of group) queueFpsInput(world.actors.get(player.id)!, packet(seq), seq * 17);
      advanceFpsWorld(world, group);
    }
    expect(world.tick).toBe(60);
    const snapshot = fpsSnapshot(world, group, group[0].id)!;
    expect(snapshot.players).toHaveLength(10);
    for (const actor of world.actors.values()) {
      expect(Number.isFinite(actor.body.x) && Number.isFinite(actor.body.y) && Number.isFinite(actor.body.z)).toBe(true);
      // Com air-strafe a velocidade pode passar do máximo de solo; o teto aqui só pega descontrole.
      expect(Math.hypot(actor.body.vx, actor.body.vz)).toBeLessThanOrEqual(FPS_PHYSICS.maxSpeed * 3);
      expect(actor.lastSeq).toBe(60);
    }
  });
});
