import { describe, expect, it, vi } from "vitest";
import type { Socket } from "socket.io-client";
import { ACTIVE_MAP } from "../../../../games/fps/shared/map";
import { initialBody, stepBody } from "../../../../games/fps/shared/movement";
import { snapshotOf, snapshotPlayer } from "../../../../games/fps/shared/testFixtures";
import { FpsSync } from "./FpsSync";
import { NetClock } from "./netClock";

const move = { forward: 1, right: 0, yaw: -2.4, jump: false, crouch: false, walk: false };
const self = (body: ReturnType<typeof initialBody>, lastSeq: number, tick: number) =>
  snapshotOf(body, lastSeq, tick, [snapshotPlayer({ id: "self", x: body.x, y: body.y, z: body.z, yaw: -2.4, crouched: body.crouched })]);
const socket = () => { const emit = vi.fn(); return { socket: { connected: true, emit } as unknown as Socket, emit }; };

describe("cliente FPS", () => {
  it("move imediatamente e corrige a posição com entradas ainda não confirmadas", () => {
    const sync = new FpsSync("self");
    const spawn = ACTIVE_MAP.spawns[0];
    const origin = initialBody(spawn.x, spawn.z);
    sync.receive(self(origin, 0, 1), 100);
    const { socket: link, emit } = socket();
    sync.step(move, 0, link); sync.step(move, 0, link);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(sync.body.z).not.toBe(origin.z);
    const serverAfterFirst = stepBody(origin, move, ACTIVE_MAP);
    sync.receive(self(serverAfterFirst, 1, 2), 150);
    expect(sync.body).toEqual(stepBody(serverAfterFirst, move, ACTIVE_MAP));
  });

  it("desenha a câmera entre o passo anterior e o atual", () => {
    const sync = new FpsSync("self");
    const spawn = ACTIVE_MAP.spawns[0];
    sync.receive(self(initialBody(spawn.x, spawn.z), 0, 1), 100);
    const { socket: link } = socket();
    for (let i = 0; i < 10; i++) sync.step(move, 0, link);
    const before = { ...sync.prevBody }, after = { ...sync.body };
    const middle = sync.renderBody(.5, { x: 0, y: 0, z: 0 });
    expect(middle.x).toBeCloseTo((before.x + after.x) / 2, 9);
    expect(middle.z).toBeCloseTo((before.z + after.z) / 2, 9);
  });

  it("morto não prevê nem manda entrada, e renascer descarta a previsão antiga", () => {
    const sync = new FpsSync("self");
    const spawn = ACTIVE_MAP.spawns[0];
    const origin = initialBody(spawn.x, spawn.z);
    sync.receive(self(origin, 0, 1), 100);
    const dead = self(origin, 0, 2); dead.combat.alive = false;
    sync.receive(dead, 116);
    const { socket: link, emit } = socket();
    expect(sync.step(move, 0, link)).toBe(false);
    expect(emit).not.toHaveBeenCalled();
    const respawn = initialBody(spawn.x + 3, spawn.z);
    sync.receive(self(respawn, 0, 3), 132);
    expect(sync.body).toEqual(respawn);
    expect(sync.visualX).toBe(0);
  });

  it("mostra outro jogador a meio caminho no relógio do servidor, não pela hora de chegada", () => {
    const sync = new FpsSync("self");
    const spawn = ACTIVE_MAP.spawns[0];
    const origin = initialBody(spawn.x, spawn.z);
    const first = self(origin, 0, 1);
    first.players.push(snapshotPlayer({ id: "friend" }));
    const second = self(origin, 0, 2);
    second.players.push(snapshotPlayer({ id: "friend", x: 10 }));
    // at = 50 e 100 no servidor; o segundo chega atrasado (rede), mas a pose segue o `at`.
    sync.receive(first, 100); sync.receive(second, 190);
    // Relógio: servidor = local - 50. Desenhado 35 ms atrás: local 160 -> servidor 110 -> 75.
    expect(sync.remotePlayer("friend", 160)?.x).toBeCloseTo(5, 0);
    expect(sync.roster.size).toBe(0);
  });

  it("extrapola pela velocidade por no máximo 100 ms quando falta pacote", () => {
    const sync = new FpsSync("self");
    const spawn = ACTIVE_MAP.spawns[0];
    const origin = initialBody(spawn.x, spawn.z);
    const first = self(origin, 0, 1);
    first.players.push(snapshotPlayer({ id: "friend", x: 0, vx: 5 }));
    sync.receive(first, 100);
    // Servidor = local - 50. Local 200 -> servidor 150 -> desenhado em 115: 65 ms além do último.
    expect(sync.remotePlayer("friend", 200)?.x).toBeCloseTo(5 * .065, 6);
    // Bem depois, para em 100 ms de extrapolação.
    expect(sync.remotePlayer("friend", 2000)?.x).toBeCloseTo(.5, 6);
  });
});

describe("relógio do servidor no cliente", () => {
  it("converte prazos do servidor para o relógio local", () => {
    const clock = new NetClock();
    // Servidor está 1 000 000 ms à frente; o pacote levou 2 ms.
    clock.observe(1_000_100, 102);
    expect(clock.serverNow(200)).toBeCloseTo(1_000_198, 6);
    // Uma recarga que termina em 1 002 600 no servidor termina em 2 602 aqui.
    expect(clock.toLocal(1_002_600)).toBeCloseTo(2_602, 6);
  });

  it("segue o pacote mais rápido e não pula com o atraso de um pacote", () => {
    const clock = new NetClock();
    clock.observe(1000, 10);
    const before = clock.serverNow(100);
    // Pacote atrasado 30 ms: a estimativa quase não se move.
    clock.observe(1100, 140);
    expect(Math.abs(clock.serverNow(100) - before)).toBeLessThan(1);
    // Pacote mais rápido que todos (latência menor): sobe na direção dele.
    clock.observe(1200, 195);
    expect(clock.serverNow(100)).toBeGreaterThan(before + 2);
  });

  it("o atraso de interpolação fica em 35 ms na LAN e cresce com a variação da rede", () => {
    const steady = new NetClock();
    for (let i = 0; i < 120; i++) steady.observe(i * 16.667, i * 16.667 + 1);
    expect(steady.interpolationDelay).toBe(35);
    const noisy = new NetClock();
    for (let i = 0; i < 240; i++) noisy.observe(i * 16.667, i * 16.667 + (i % 2 ? 30 : 1));
    expect(noisy.interpolationDelay).toBeGreaterThan(50);
    expect(noisy.interpolationDelay).toBeLessThanOrEqual(100);
  });
});
