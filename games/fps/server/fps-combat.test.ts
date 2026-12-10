import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_MAP } from "../shared/map";
import { FPS_PHYSICS } from "../shared/movement";
import type { FpsPlayer } from "../shared/types";
import { advanceFpsWorld, chooseFpsSpawn, combatAction, createFpsWorld, respawnFpsActor, type FpsActor } from "./fps-world";

const players: FpsPlayer[] = [0, 1].map((n) => ({ id: `p${n}`, token: `secret${n}`, name: `P${n}`, ready: true, connected: true, color: "#fff", team: n === 0 ? "ct" as const : "tr" as const }));
const fire = (seq: number, pitch = 0, shotAt = 1000) => ({ type: "fire" as const, seq, yaw: 0, pitch, shotAt });

/**
 * Atirador e alvo frente a frente em campo aberto: o atirador em (x, 0) olhando para -z
 * (yaw 0) e o alvo 10 m à frente. A região 0 do mapa é aberta, então nada bloqueia o raio.
 */
function duel(at = 1000, shooterZ = 0, targetZ = -10) {
  const world = createFpsWorld(players);
  const shooter = world.actors.get("p0")!;
  const target = world.actors.get("p1")!;
  for (const [actor, z] of [[shooter, shooterZ], [target, targetZ]] as const) {
    actor.body.x = 0; actor.body.z = z;
    actor.history = [{ at, x: 0, y: 0, z, yaw: 0, crouched: false }];
  }
  return { world, shooter, target };
}
/** Altura do olho menos a do peito, convertida em pitch para a distância do duelo. */
const aimAtChest = (distance: number) => Math.atan2(1.33 - FPS_PHYSICS.eyeStanding, distance);
const aimAtHead = (distance: number) => Math.atan2(1.7 - FPS_PHYSICS.eyeStanding, distance);

describe("combate FPS autoritativo", () => {
  afterEach(() => vi.useRealTimers());

  it("acerta o peito, aplica o kevlar e desconta munição", () => {
    const { world, shooter, target } = duel();
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000)).toBe(true);
    // AK no peito com kevlar: 36 * 0,7 = 25 de dano.
    expect(target.health).toBe(75);
    expect(target.armor).toBeLessThan(100);
    expect(target.event?.type).toBe("hit");
    expect(shooter.ammo.ak47.magazine).toBe(29);
    expect(shooter.hits).toBe(1);
    expect(shooter.shots).toBe(1);
  });

  it("tiro na cabeça de AK mata de uma vez mesmo com capacete", () => {
    const { world, target } = duel();
    expect(combatAction(world, players, "p0", fire(1, aimAtHead(10)), 1000)).toBe(true);
    expect(target.event?.type).toBe("death");
    expect(target.alive).toBe(false);
    expect(target.health).toBe(0);
    expect(world.actors.get("p0")!.headshots).toBe(1);
    expect(world.actors.get("p0")!.kills).toBe(1);
  });

  it("limita o disparo pela cadência e pela munição", () => {
    const { world, shooter } = duel();
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000)).toBe(true);
    // A AK dispara a cada 100 ms: 50 ms depois o tiro é recusado.
    expect(combatAction(world, players, "p0", fire(2, aimAtChest(10)), 1050)).toBe(false);
    expect(combatAction(world, players, "p0", fire(3, aimAtChest(10)), 1120)).toBe(true);
    shooter.ammo.ak47.magazine = 0;
    expect(combatAction(world, players, "p0", fire(4, aimAtChest(10)), 2000)).toBe(false);
  });

  it("o recuo desvia os tiros seguintes do spray", () => {
    const { world, target } = duel();
    const pitch = aimAtChest(10);
    combatAction(world, players, "p0", fire(1, pitch), 1000);
    const primeiro = target.health;
    // Dez tiros adiante o padrão já levou a mira bem acima do peito.
    for (let seq = 2; seq <= 11; seq++) combatAction(world, players, "p0", fire(seq, pitch), 1000 + (seq - 1) * 110);
    const perdaPorTiro = (100 - target.health) / 11;
    expect(primeiro).toBeLessThan(100);
    expect(perdaPorTiro).toBeLessThan(100 - primeiro);
  });

  it("parede bloqueia o raio", () => {
    const { world, target } = duel();
    const wall = ACTIVE_MAP.boxes.find((box) => box.material === "clay")!;
    const saved = { x: wall.x, z: wall.z, width: wall.width, depth: wall.depth, height: wall.height };
    Object.assign(wall, { x: 0, z: -5, width: 6, depth: 1, height: 4 });
    try {
      combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000);
      expect(target.health).toBe(100);
    } finally { Object.assign(wall, saved); }
  });

  it("não causa dano em quem está com proteção de respawn, e volta a causar quando expira", () => {
    const { world, shooter, target } = duel();
    target.protectedUntil = 3000;
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000)).toBe(true);
    expect(target.health).toBe(100);
    expect(shooter.hits).toBe(0);
    expect(shooter.shots).toBe(1);
    expect(combatAction(world, players, "p0", fire(2, aimAtChest(10)), 3000)).toBe(true);
    expect(target.health).toBeLessThan(100);
  });

  it("a própria proteção do atirador não impede que ele acerte", () => {
    const { world, shooter, target } = duel();
    shooter.protectedUntil = 9000;
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000)).toBe(true);
    expect(target.health).toBeLessThan(100);
    expect(shooter.protectedUntil).toBe(0);
  });

  it("troca de arma só entre as do loadout, e a recarga termina sozinha", async () => {
    vi.useFakeTimers();
    const { world, shooter } = duel();
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "knife" }, 1000)).toBe(true);
    expect(shooter.weapon).toBe("knife");
    // A AWP não está no loadout padrão (AK + faca).
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "awp" }, 1000)).toBe(false);
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "ak47" }, 1000)).toBe(true);
    shooter.ammo.ak47.magazine = 0;
    expect(combatAction(world, players, "p0", { type: "reload" }, 2000)).toBe(true);
    for (let tick = 0; tick < 200; tick++) {
      const now = 2000 + tick * 20;
      vi.setSystemTime(now);
      advanceFpsWorld(world, players);
    }
    expect(shooter.ammo.ak47.magazine).toBe(30);
    expect(shooter.ammo.ak47.reserve).toBe(60);
  });

  it("o loadout escolhido vale na próxima vida", () => {
    const { world, shooter } = duel();
    expect(combatAction(world, players, "p0", { type: "loadout", primary: "awp" }, 1000)).toBe(true);
    expect(shooter.loadout).toEqual({ primary: "awp" });
    expect(shooter.weapon).toBe("awp");
    expect(shooter.ammo.awp.magazine).toBe(7);
    expect(shooter.ammo.ak47.magazine).toBe(0);
    // Loadout inválido cai no padrão em vez de aceitar qualquer coisa.
    combatAction(world, players, "p0", { type: "loadout", primary: "knife" } as never, 1000);
    expect(shooter.loadout).toEqual({ primary: "ak47" });
  });

  it("a luneta só funciona em arma que tem zoom", () => {
    const { world, shooter } = duel();
    expect(combatAction(world, players, "p0", { type: "scope", level: 1 }, 1000)).toBe(false);
    combatAction(world, players, "p0", { type: "loadout", primary: "awp" }, 1000);
    expect(combatAction(world, players, "p0", { type: "scope", level: 2 }, 1000)).toBe(true);
    expect(shooter.scopeLevel).toBe(2);
    combatAction(world, players, "p0", { type: "scope", level: 9 }, 1000);
    expect(shooter.scopeLevel).toBe(2);
  });

  it("a faca executa pelas costas e machuca pouco de frente", () => {
    const frente = duel(1000, 0, -1);
    combatAction(frente.world, players, "p0", { type: "loadout", primary: "ak47" }, 1000);
    combatAction(frente.world, players, "p0", { type: "weapon", weapon: "knife" }, 1000);
    // Alvo olhando para o atacante (yaw PI, de frente para +z).
    frente.target.history = [{ at: 1000, x: 0, y: 0, z: -1, yaw: Math.PI, crouched: false }];
    combatAction(frente.world, players, "p0", { ...fire(1, aimAtChest(1)), heavy: true }, 1000);
    expect(frente.target.alive).toBe(true);
    expect(frente.target.health).toBeLessThan(100);

    const costas = duel(1000, 0, -1);
    combatAction(costas.world, players, "p0", { type: "weapon", weapon: "knife" }, 1000);
    // Alvo de costas (yaw 0, olhando para -z, no mesmo sentido do atacante).
    costas.target.history = [{ at: 1000, x: 0, y: 0, z: -1, yaw: 0, crouched: false }];
    combatAction(costas.world, players, "p0", { ...fire(1, aimAtChest(1)), heavy: true }, 1000);
    expect(costas.target.alive).toBe(false);
  });

  it("renascer devolve vida, armadura, munição e a arma primária", () => {
    const { world, shooter } = duel();
    shooter.health = 7; shooter.armor = 0; shooter.alive = false;
    shooter.ammo.ak47.magazine = 1; shooter.weapon = "knife"; shooter.scopeLevel = 0;
    respawnFpsActor(world, shooter, 5000);
    expect(shooter.health).toBe(100);
    expect(shooter.armor).toBe(100);
    expect(shooter.helmet).toBe(true);
    expect(shooter.alive).toBe(true);
    expect(shooter.weapon).toBe("ak47");
    expect(shooter.ammo.ak47.magazine).toBe(30);
    expect(shooter.protectedUntil).toBe(7000);
    expect(shooter.event?.type).toBe("respawn");
  });

  it("escolhe o ponto de respawn mais distante dos inimigos", () => {
    const world = createFpsWorld(players);
    const respawning = world.actors.get("p0")! as FpsActor;
    const enemy = world.actors.get("p1")!;
    const own = ACTIVE_MAP.spawns.filter((point) => point.team === respawning.team);
    enemy.body.x = own[0].x; enemy.body.z = own[0].z;
    const spawn = chooseFpsSpawn(world, respawning);
    // Só os pontos do próprio time entram na escolha.
    expect(own).toContainEqual(spawn);
    const distances = own.map((point) => Math.hypot(point.x - enemy.body.x, point.z - enemy.body.z));
    expect(Math.hypot(spawn.x - enemy.body.x, spawn.z - enemy.body.z)).toBe(Math.max(...distances));
  });

  it("não aceita ação de quem está morto, nem sequência repetida", () => {
    const { world, shooter } = duel();
    expect(combatAction(world, players, "p0", fire(5, aimAtChest(10)), 1000)).toBe(true);
    expect(combatAction(world, players, "p0", fire(5, aimAtChest(10)), 2000)).toBe(false);
    shooter.alive = false;
    expect(combatAction(world, players, "p0", fire(9, aimAtChest(10)), 3000)).toBe(false);
    expect(combatAction(world, players, "p0", { type: "reload" }, 3000)).toBe(false);
    // Escolher equipamento morto é permitido: é a tela de renascimento.
    expect(combatAction(world, players, "p0", { type: "loadout", primary: "shotgun" }, 3000)).toBe(true);
  });
});
