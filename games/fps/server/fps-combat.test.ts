import { afterEach, describe, expect, it, vi } from "vitest";
import { patioMap } from "../shared/map";
import type { FpsPlayer } from "../shared/types";
import { chooseFpsSpawn, combatAction, createFpsWorld } from "./fps-world";

const players: FpsPlayer[] = [0, 1].map((n) => ({ id: `p${n}`, token: `secret${n}`, name: `P${n}`, ready: true, connected: true, color: "#fff" }));
const fire = (seq: number, pitch = 0, shotAt = 1000) => ({ type: "fire" as const, seq, yaw: 0, pitch, shotAt });

describe("combate FPS autoritativo", () => {
  afterEach(() => vi.useRealTimers());
  it("acerta hitbox de cabeça com o hitscan e limita disparo pela cadência e munição", () => {
    const world = createFpsWorld(players); const shooter = world.actors.get("p0")!; const target = world.actors.get("p1")!;
    shooter.body.x = -6; shooter.body.z = 0; shooter.history = [{ at: 1000, x: -6, y: 0, z: 0, crouched: false }];
    target.body.x = -6; target.body.z = -10; target.history = [{ at: 1000, x: -6, y: 0, z: -10, crouched: false }];
    expect(combatAction(world, players, "p0", fire(1, -.004), 1000)).toBe(true);
    expect(target.health).toBe(5);
    expect(target.event?.type).toBe("headshot");
    expect(shooter.ammo.rifle.magazine).toBe(29);
    expect(combatAction(world, players, "p0", fire(2), 1050)).toBe(false);
  });

  it("parede bloqueia o raio e tiros fora da janela histórica são limitados", () => {
    const world = createFpsWorld(players); const shooter = world.actors.get("p0")!; const target = world.actors.get("p1")!;
    shooter.body.x = -6; shooter.body.z = 0; shooter.history = [{ at: 1000, x: -6, y: 0, z: 0, crouched: false }];
    target.body.x = -6; target.body.z = -10; target.history = [{ at: 1000, x: -6, y: 0, z: -10, crouched: false }];
    const wall = patioMap.boxes[14]; wall.x = -6; wall.z = -5; wall.width = 4; wall.depth = 1; wall.height = 4;
    try { combatAction(world, players, "p0", fire(1, 0, 0), 1000); expect(target.health).toBe(100); }
    finally { wall.x = 0; wall.z = -18; wall.width = 9; wall.depth = 2; wall.height = 3.2; }
  });

  it("desconta munição, permite troca de arma e termina a recarga", async () => {
    vi.useFakeTimers(); const world = createFpsWorld(players); const actor = world.actors.get("p0")!;
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "pistol" }, 1000)).toBe(true);
    for (let i = 0; i < 12; i++) combatAction(world, players, "p0", fire(i + 1), 1000 + i * 300);
    expect(actor.ammo.pistol.magazine).toBe(0);
    expect(combatAction(world, players, "p0", fire(13), 5000)).toBe(false);
    expect(combatAction(world, players, "p0", { type: "reload" }, 5000)).toBe(true);
    for (let tick = 0; tick < 75; tick++) { const now = 6000 + tick * 17; for (const item of world.actors.values()) { item.history.push({ at: now, x: item.body.x, y: item.body.y, z: item.body.z, crouched: false }); } (await import("./fps-world")).advanceFpsWorld(world, players); }
    expect(actor.ammo.pistol.magazine).toBe(12);
    expect(actor.ammo.pistol.reserve).toBe(36);
  });

  it("escolhe o ponto de respawn mais distante dos inimigos", () => {
    const world = createFpsWorld(players); const respawning = world.actors.get("p0")!; const enemy = world.actors.get("p1")!;
    enemy.body.x=0;enemy.body.z=0;
    const spawn=chooseFpsSpawn(world,respawning);
    const maximum=Math.max(...patioMap.spawns.map((point)=>Math.hypot(point.x,point.z)));
    expect(Math.hypot(spawn.x,spawn.z)).toBe(maximum);
  });
});
