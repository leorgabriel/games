import { describe, expect, it } from "vitest";
import { FPS_PHYSICS } from "../shared/movement";
import type { FpsInputPacket, FpsPlayer } from "../shared/types";
import { advanceFpsWorld, createFpsWorld, fpsSnapshot, queueFpsInput } from "./fps-world";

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
    for (let seq = 2; seq <= 31; seq++) queueFpsInput(actor, packet(seq), 1000);
    expect(actor.queue.length).toBe(30);
    expect(queueFpsInput(actor, packet(32), 1000)).toBe(false);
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
