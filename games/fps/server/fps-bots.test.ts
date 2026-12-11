import { describe, expect, it } from "vitest";
import { horizontalSpeed } from "../shared/movement.js";
import type { FpsPlayer } from "../shared/types.js";
import { advanceFpsWorld, createFpsWorld } from "./fps-world.js";
import { advanceFpsBots, botLoadout, createFpsBotBrains, fpsHasLineOfSight } from "./fps-bots.js";

const players: FpsPlayer[] = [
  { id: "alvo", token: "h", name: "Humano", ready: true, connected: true, color: "#fff", team: "ct" },
  { id: "bot", token: "b", name: "Bot 1", ready: true, connected: true, color: "#aaa", team: "tr", isBot: true },
];

/** Posiciona os dois atores e devolve o mundo pronto. */
function arena(bot: [number, number], human: [number, number]) {
  const world = createFpsWorld(players);
  const botActor = world.actors.get("bot")!;
  const humanActor = world.actors.get("alvo")!;
  [botActor.body.x, botActor.body.z] = bot;
  [humanActor.body.x, humanActor.body.z] = human;
  return { world, botActor, humanActor, brains: createFpsBotBrains(players) };
}

describe("IA de bots FPS", () => {
  it("enxerga em campo aberto e é bloqueado pelas paredes do mid", () => {
    expect(fpsHasLineOfSight({ x: -19.8, y: 1.6, z: 20.9 }, { x: -14.72, y: 1.3, z: 20.9 })).toBe(true);
    // O corredor central tem parede em x = -4,4 e x = 4,4: atravessar o mapa na altura z = 8,8 é bloqueado.
    expect(fpsHasLineOfSight({ x: -11, y: 1.6, z: 8.8 }, { x: 11, y: 1.3, z: 8.8 })).toBe(false);
  });

  it("segue waypoints quando não encontra alvo visível", () => {
    const { world, botActor, brains } = arena([-11, 8.8], [11, 8.8]);
    advanceFpsBots(world, players, brains, "medio", 1000);
    expect(botActor.queue).toHaveLength(1);
    expect(botActor.queue[0].input.forward).toBeGreaterThan(0);
    expect(botActor.shots).toBe(0);
  });

  it("espera o tempo de reação antes de disparar contra um alvo visível", () => {
    const { world, botActor, humanActor, brains } = arena([-19.8, 20.9], [-14.72, 20.9]);
    advanceFpsBots(world, players, brains, "medio", 1000);
    expect(botActor.shots).toBe(0);
    advanceFpsBots(world, players, brains, "medio", 1700);
    expect(botActor.shots).toBe(1);
    expect(humanActor.health).toBeLessThan(100);
  });

  it("freia para atirar em vez de disparar correndo", () => {
    const { world, botActor, brains } = arena([-19.8, 20.9], [-14.72, 20.9]);
    // Bot já em deslocamento, como se vinha correndo por um corredor.
    botActor.body.vx = 5; botActor.body.vz = 2;
    expect(horizontalSpeed(botActor.body)).toBeGreaterThan(2);
    advanceFpsBots(world, players, brains, "medio", 1000); // vê o alvo e começa a reagir
    advanceFpsBots(world, players, brains, "medio", 1700); // passado o tempo de reação, engaja
    // Engajando, o comando que ele emite é de parar, não de avançar.
    const command = botActor.queue.at(-1)!;
    expect(command.input.forward).toBe(0);
    expect(command.input.right).toBe(0);
    // E, ainda em velocidade, não gasta o pente: só atira depois de frear.
    expect(botActor.shots).toBe(0);
  });

  it("cada dificuldade recebe um loadout coerente", () => {
    expect(botLoadout("facil").primary).toBe("m4a1");
    expect(botLoadout("dificil").primary).toBe("ak47");
    expect(botLoadout("medio").primary).toBe("m4a1");
    // Devolve uma cópia, para um bot não alterar a tabela de dificuldade.
    const copy = botLoadout("medio");
    copy.primary = "awp";
    expect(botLoadout("medio").primary).toBe("m4a1");
  });

  it("o bot difícil compensa o recuo mais que o fácil", () => {
    const alvoLonge: [number, number] = [-14.72, 20.9];
    const facil = arena([-19.8, 20.9], alvoLonge);
    const dificil = arena([-19.8, 20.9], alvoLonge);
    for (const [cenario, nivel] of [[facil, "facil"], [dificil, "dificil"]] as const) {
      cenario.botActor.shotIndex = 8;
      advanceFpsBots(cenario.world, players, cenario.brains, nivel, 1000);
      // No meio de um spray: o índice só vale se o último tiro foi agora há pouco.
      cenario.botActor.shotIndex = 8; cenario.botActor.lastShotAt = 3990;
      advanceFpsBots(cenario.world, players, cenario.brains, nivel, 4000);
    }
    const miraFacil = facil.botActor.queue.at(-1)!.pitch;
    const miraDificil = dificil.botActor.queue.at(-1)!.pitch;
    // Compensar significa puxar a mira para baixo contra o padrão que sobe.
    expect(miraDificil).toBeLessThan(miraFacil);
  });

  it("a precisão cresce com a dificuldade e cai com a distância", () => {
    // Banco determinístico: bot contra alvo parado numa faixa aberta (z = 38, além das muralhas), sem paredes
    // no caminho. Sem perambulação pelo mapa, o resultado é estável e comparável entre níveis.
    const bench = (nivel: Parameters<typeof advanceFpsBots>[3], distancia: number) => {
      // Dispersão com semente fixa: o resultado não pode depender da sorte do Math.random.
      let seed = 12345;
      const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const world = createFpsWorld(players, undefined, random);
      const bot = world.actors.get("bot")!, alvo = world.actors.get("alvo")!;
      const loadout = botLoadout(nivel);
      bot.loadout = loadout; bot.weapon = loadout.primary;
      bot.ammo[loadout.primary] = { magazine: 30, reserve: 9999 };
      bot.body.x = -33.85; bot.body.z = 32.15;
      const brains = createFpsBotBrains(players);
      for (let tick = 0; tick < 420; tick++) {
        // Alvo imortal e imóvel: isola a mira do bot de tudo o mais.
        alvo.alive = true; alvo.health = 100; alvo.armor = 100;
        alvo.body.x = -33.85 + distancia; alvo.body.z = 32.15; alvo.body.vx = 0; alvo.body.vz = 0;
        // O bot também fica no lugar: senão, na espera da reação, ele anda até o alvo e a distância do teste se perde.
        bot.body.x = -33.85; bot.body.z = 32.15; bot.body.vx = 0; bot.body.vz = 0;
        advanceFpsBots(world, players, brains, nivel, 1000 + tick * (1000 / 60));
        advanceFpsWorld(world, players, 1000 + tick * (1000 / 60));
      }
      return bot.shots ? bot.hits / bot.shots : 0;
    };

    const perto = { facil: bench("facil", 8), medio: bench("medio", 8), dificil: bench("dificil", 8) };
    expect(perto.facil).toBeLessThan(perto.medio);
    expect(perto.medio).toBeLessThanOrEqual(perto.dificil);

    const media = { facil: bench("facil", 20), medio: bench("medio", 20), dificil: bench("dificil", 20) };
    expect(media.facil).toBeLessThan(media.medio);
    expect(media.medio).toBeLessThan(media.dificil);

    // Mais longe todos erram mais: ninguém vira atirador perfeito à distância.
    expect(bench("dificil", 35)).toBeLessThan(media.dificil);
    expect(media.dificil).toBeLessThan(perto.dificil);
  });

  it("anda na velocidade de um jogador (uma entrada por tick, não uma a cada 100 ms)", () => {
    const world = createFpsWorld(players);
    const bot = world.actors.get("bot")!, alvo = world.actors.get("alvo")!;
    // Sem inimigo vivo: o bot só patrulha.
    alvo.alive = false; alvo.respawnAt = 0;
    const brains = createFpsBotBrains(players);
    const tick = 1000 / 60;
    let travelled = 0, best = 0;
    const window: { x: number; z: number }[] = [];
    for (let step = 0; step < 60 * 6; step++) {
      const at = 1000 + step * tick;
      advanceFpsBots(world, players, brains, "medio", at);
      const before = { x: bot.body.x, z: bot.body.z };
      advanceFpsWorld(world, players, at);
      travelled += Math.hypot(bot.body.x - before.x, bot.body.z - before.z);
      // Melhor trecho de 1 s em linha reta (deslocamento líquido, não o caminho).
      window.push({ x: bot.body.x, z: bot.body.z });
      if (window.length > 60) window.shift();
      if (window.length === 60) best = Math.max(best, Math.hypot(window[59].x - window[0].x, window[59].z - window[0].z) / (59 / 60));
    }
    expect(bot.queue.length).toBeLessThanOrEqual(1);
    expect(best).toBeGreaterThanOrEqual(4);
    expect(travelled / 6).toBeGreaterThan(3);
  });

  it("abate de bot entra no feed e no placar do time", () => {
    const world = createFpsWorld(players);
    const bot = world.actors.get("bot")!, alvo = world.actors.get("alvo")!;
    const brains = createFpsBotBrains(players);
    for (let step = 0; step < 60 * 20 && alvo.alive; step++) {
      bot.body.x = -33.85; bot.body.z = 32.15; bot.body.vx = 0; bot.body.vz = 0;
      alvo.body.x = -28.77; alvo.body.z = 32.15; alvo.body.vx = 0; alvo.body.vz = 0;
      const at = 1000 + step * (1000 / 60);
      advanceFpsBots(world, players, brains, "dificil", at);
      advanceFpsWorld(world, players, at);
    }
    expect(alvo.alive).toBe(false);
    expect(world.teamScore.tr).toBe(1);
    expect(world.feed[0]).toMatchObject({ actor: "Bot 1", target: "Humano", actorTeam: "tr" });
  });

  it("com pouca vida procura um ponto fora da vista do inimigo", () => {
    const { world, botActor, humanActor, brains } = arena([-19.8, 20.9], [-14.72, 20.9]);
    botActor.health = 20;
    advanceFpsBots(world, players, brains, "medio", 1000);
    const brain = brains.get("bot")!;
    expect(brain.mode).toBe("cover");
    const eye = { x: humanActor.body.x, y: 1.6, z: humanActor.body.z };
    expect(fpsHasLineOfSight(eye, { x: brain.cover!.x, y: 1, z: brain.cover!.z })).toBe(false);
  });

  it("ouve um tiro atrás da parede e vai investigar", () => {
    const { world, botActor, humanActor, brains } = arena([-11, 8.8], [0, 8.8]);
    humanActor.lastShotAt = 1000;
    advanceFpsBots(world, players, brains, "medio", 1100);
    expect(brains.get("bot")!.mode).toBe("hunt");
    const command = botActor.queue.at(-1)!;
    expect(command.input.forward).toBeGreaterThan(0);
    // Olha para o lado de onde veio o tiro (leste, yaw = -90°).
    expect(Math.abs(command.input.yaw + Math.PI / 2)).toBeLessThan(.2);
    expect(botActor.shots).toBe(0);
  });
});
