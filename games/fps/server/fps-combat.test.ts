import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_MAP } from "../shared/map";
import { FPS_PHYSICS } from "../shared/movement";
import type { FpsPlayer } from "../shared/types";
import { advanceFpsWorld, applyFpsLoadout, chooseFpsSpawn, combatAction, createFpsWorld, respawnFpsActor, rewindActor, type FpsActor } from "./fps-world";

const players: FpsPlayer[] = [0, 1].map((n) => ({ id: `p${n}`, token: `secret${n}`, name: `P${n}`, ready: true, connected: true, color: "#fff", team: n === 0 ? "ct" as const : "tr" as const }));
const fire = (seq: number, pitch = 0, viewAt = 1000) => ({ type: "fire" as const, seq, yaw: 0, pitch, viewAt });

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
    expect(world.events.find((event) => event.type === "hit")).toMatchObject({ shooter: "p0", victim: "p1", damage: 25, region: "chest", headshot: false, killed: false });
    expect(shooter.ammo.ak47.magazine).toBe(29);
    expect(shooter.hits).toBe(1);
    expect(shooter.shots).toBe(1);
  });

  it("tiro na cabeça de AK mata de uma vez mesmo com capacete", () => {
    const { world, target } = duel();
    expect(combatAction(world, players, "p0", fire(1, aimAtHead(10)), 1000)).toBe(true);
    expect(world.events.find((event) => event.type === "kill")).toMatchObject({ killer: "p0", victim: "p1", weapon: "ak47", headshot: true });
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

  it("o loadout escolhido vale na próxima vida, sem trocar a arma nem recarregar agora", () => {
    const { world, shooter } = duel();
    shooter.ammo.ak47.magazine = 3;
    expect(combatAction(world, players, "p0", { type: "loadout", primary: "awp" }, 1000)).toBe(true);
    expect(shooter.loadout).toEqual({ primary: "awp" });
    // Vivo: continua com a AK e a munição que tinha; a AWP nem pode ser sacada nesta vida.
    expect(shooter.weapon).toBe("ak47");
    expect(shooter.ammo.ak47.magazine).toBe(3);
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "awp" }, 1000)).toBe(false);
    shooter.alive = false;
    respawnFpsActor(world, shooter, 5000);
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
    applyFpsLoadout(shooter, { primary: "awp" });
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
    combatAction(frente.world, players, "p0", { ...fire(1, aimAtChest(1)), heavy: true }, 1400); // depois do saque da faca (300 ms)
    expect(frente.target.alive).toBe(true);
    expect(frente.target.health).toBeLessThan(100);

    const costas = duel(1000, 0, -1);
    combatAction(costas.world, players, "p0", { type: "weapon", weapon: "knife" }, 1000);
    // Alvo de costas (yaw 0, olhando para -z, no mesmo sentido do atacante).
    costas.target.history = [{ at: 1000, x: 0, y: 0, z: -1, yaw: 0, crouched: false }];
    combatAction(costas.world, players, "p0", { ...fire(1, aimAtChest(1)), heavy: true }, 1400); // depois do saque da faca (300 ms)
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
    expect(world.events.at(-1)).toMatchObject({ type: "respawn", actor: "p0", protectedUntil: 7000 });
  });

  it("renasce longe dos inimigos, sorteando entre os pontos livres", () => {
    const world = createFpsWorld(players);
    const respawning = world.actors.get("p0")! as FpsActor;
    const enemy = world.actors.get("p1")!;
    const own = ACTIVE_MAP.spawns.filter((point) => point.team === respawning.team);
    enemy.body.x = own[0].x; enemy.body.z = own[0].z;
    const distances = own.map((point) => Math.hypot(point.x - enemy.body.x, point.z - enemy.body.z));
    const chosen = new Set<string>();
    for (const roll of [0, .3, .6, .99]) {
      const spawn = chooseFpsSpawn(world, respawning, () => roll);
      // Só os pontos do próprio time entram na escolha, nunca o que tem inimigo em cima.
      expect(own).toContainEqual(spawn);
      expect(spawn).not.toEqual(own[0]);
      expect(Math.hypot(spawn.x - enemy.body.x, spawn.z - enemy.body.z)).toBeGreaterThanOrEqual(Math.min(10, Math.max(...distances)));
      chosen.add(`${spawn.x},${spawn.z}`);
    }
    // Com mais de um ponto seguro, o sorteio não cai sempre no mesmo.
    if (distances.filter((distance) => distance >= 10).length > 1) expect(chosen.size).toBeGreaterThan(1);
  });

  it("não nasce em cima de quem já está no ponto", () => {
    const group: FpsPlayer[] = [0, 1, 2, 3].map((n) => ({ id: `c${n}`, token: `t${n}`, name: `C${n}`, ready: true, connected: true, color: "#fff", team: "ct" as const }));
    const world = createFpsWorld(group);
    const positions = [...world.actors.values()].map((actor) => `${actor.body.x},${actor.body.z}`);
    expect(new Set(positions).size).toBe(positions.length);
    const [first, second] = [world.actors.get("c0")!, world.actors.get("c1")!];
    second.alive = false;
    for (let i = 0; i < 10; i++) {
      const spawn = chooseFpsSpawn(world, second);
      expect(spawn.x === first.body.x && spawn.z === first.body.z).toBe(false);
    }
  });

  it("rebobina o alvo interpolando entre amostras do histórico", () => {
    const { world, target } = duel(1000);
    // Alvo andou de x = 0 (t = 1000) até x = 2 (t = 1100); quem atirou o via em t = 1050, em x = 1.
    target.history = [{ at: 1000, x: 0, y: 0, z: -10, yaw: 0, crouched: false }, { at: 1100, x: 2, y: 0, z: -10, yaw: 0, crouched: false }];
    target.body.x = 2;
    expect(rewindActor(target, 1050).x).toBeCloseTo(1, 6);
    expect(rewindActor(target, 2000).x).toBe(2);
    // Atirando reto em x = 1: só acerta porque o servidor rebobinou para onde o alvo estava na tela.
    const shooter = world.actors.get("p0")!;
    shooter.body.x = 1;
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10), 1050), 1100)).toBe(true);
    expect(target.health).toBeLessThan(100);
    // Sem rebobinar (vendo o agora), o mesmo tiro passaria a 1 m do alvo.
    const again = duel(1000);
    again.target.history = target.history.map((sample) => ({ ...sample }));
    again.target.body.x = 2;
    again.shooter.body.x = 1;
    combatAction(again.world, players, "p0", { type: "fire", seq: 1, yaw: 0, pitch: aimAtChest(10), viewAt: 1100 }, 1100);
    expect(again.target.health).toBe(100);
  });

  it("não rebobina além de 400 ms", () => {
    const { world, target } = duel(1000);
    target.history = [{ at: 1000, x: 0, y: 0, z: -10, yaw: 0, crouched: false }, { at: 1500, x: 5, y: 0, z: -10, yaw: 0, crouched: false }];
    // Pediu t = 1000, mas o limite leva para t = 1100: x = 1, fora da mira em x = 0.
    combatAction(world, players, "p0", fire(1, aimAtChest(10), 1000), 1500);
    expect(target.health).toBe(100);
  });

  it("evento de tiro traz ponto, normal e material da parede atingida", () => {
    const { world } = duel();
    const wall = ACTIVE_MAP.boxes.find((box) => box.material === "clay")!;
    const saved = { x: wall.x, z: wall.z, width: wall.width, depth: wall.depth, height: wall.height, y: wall.y };
    Object.assign(wall, { x: 0, z: -5, width: 6, depth: 1, height: 4, y: 0 });
    try {
      combatAction(world, players, "p0", fire(1, 0), 1000);
      const shot = world.events.find((event) => event.type === "shot");
      expect(shot).toMatchObject({ shooter: "p0", weapon: "ak47", surface: "clay", normal: { x: 0, y: 0, z: 1 } });
      if (shot?.type !== "shot") throw new Error("sem tiro");
      expect(shot.hitPoint.z).toBeCloseTo(-4.5, 4);
      expect(shot.from.y).toBeCloseTo(FPS_PHYSICS.eyeStanding, 4);
    } finally { Object.assign(wall, saved); }
  });

  it("a escopeta manda todos os bagos no evento, e o tiro no corpo gera hit ligado ao shot", () => {
    const { world, shooter } = duel(1000, 0, -4);
    applyFpsLoadout(shooter, { primary: "shotgun" });
    combatAction(world, players, "p0", fire(1, aimAtChest(4)), 1000);
    const shot = world.events.find((event) => event.type === "shot");
    if (shot?.type !== "shot") throw new Error("sem tiro");
    expect(shot.pellets).toHaveLength(9);
    const hits = world.events.filter((event) => event.type === "hit");
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) if (hit.type === "hit") expect(hit.shotId).toBe(shot.id);
  });

  it("a AWP tem tempo de saque e trocar de arma não zera a cadência", () => {
    const { world, shooter } = duel();
    applyFpsLoadout(shooter, { primary: "awp" });
    // Sacar a AWP leva 1,1 s: trocar e atirar logo em seguida é recusado.
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "knife", seq: 1 }, 1000)).toBe(true);
    expect(combatAction(world, players, "p0", { type: "weapon", weapon: "awp", seq: 2 }, 1100)).toBe(true);
    expect(shooter.weaponAck).toBe(2);
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1500)).toBe(false);
    expect(combatAction(world, players, "p0", fire(2, aimAtChest(10)), 2200)).toBe(true);
    // Trocar para a faca e voltar não pula o ferrolho de 1,46 s (próximo tiro só em 3660).
    combatAction(world, players, "p0", { type: "weapon", weapon: "knife", seq: 3 }, 2300);
    combatAction(world, players, "p0", { type: "weapon", weapon: "awp", seq: 4 }, 2350);
    expect(combatAction(world, players, "p0", fire(3, aimAtChest(10)), 3500)).toBe(false);
    expect(combatAction(world, players, "p0", fire(4, aimAtChest(10)), 3660)).toBe(true);
  });

  it("a cadência tolera um tick de variação sem acelerar o ritmo", () => {
    const { world, shooter } = duel();
    expect(combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000)).toBe(true);
    // 10 ms antes da janela (variação da rede) ainda vale...
    expect(combatAction(world, players, "p0", fire(2, aimAtChest(10)), 1090)).toBe(true);
    // ...mas a próxima conta de 1200, não de 1190.
    expect(shooter.nextFireAt).toBe(1200);
  });

  it("a luneta melhora a precisão da AWP e fecha depois do tiro", () => {
    const { world, shooter } = duel();
    applyFpsLoadout(shooter, { primary: "awp" });
    combatAction(world, players, "p0", { type: "scope", level: 1 }, 1000);
    combatAction(world, players, "p0", fire(1, aimAtChest(10)), 1000);
    expect(shooter.scopeLevel).toBe(0);
  });

  it("abate conta no placar do time e no feed, para humanos e bots", () => {
    const bots: FpsPlayer[] = [{ ...players[0], isBot: true, name: "Bot 1" }, players[1]];
    const { world } = duel();
    combatAction(world, bots, "p0", fire(1, aimAtHead(10)), 1000);
    expect(world.teamScore).toEqual({ ct: 1, tr: 0 });
    expect(world.feed[0]).toMatchObject({ actor: "Bot 1", target: "P1", actorTeam: "ct", targetTeam: "tr", headshot: true });
    expect(world.feedVersion).toBe(1);
  });

  it("o morto cai com a gravidade e renasce sozinho, sem timer", () => {
    const { world, target } = duel();
    combatAction(world, players, "p0", fire(1, aimAtHead(10)), 1000);
    target.body.y = 3; target.body.grounded = false;
    advanceFpsWorld(world, players, 1100);
    expect(target.body.y).toBeLessThan(3);
    advanceFpsWorld(world, players, 3999);
    expect(target.alive).toBe(false);
    advanceFpsWorld(world, players, 4000);
    expect(target.alive).toBe(true);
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
