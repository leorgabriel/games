import { describe, expect, it, vi } from "vitest";
import type { Socket } from "socket.io-client";
import { ACTIVE_MAP } from "../../../../games/fps/shared/map";
import { initialBody, stepBody } from "../../../../games/fps/shared/movement";
import { snapshotOf, snapshotPlayer } from "../../../../games/fps/shared/testFixtures";
import { FpsSync } from "./FpsSync";

const move = { forward: 1, right: 0, yaw: -2.4, jump: false, crouch: false, walk: false };
const self = (body: ReturnType<typeof initialBody>, lastSeq: number, tick: number) =>
  snapshotOf(body, lastSeq, tick, [snapshotPlayer({ id: "self", name: "Eu", x: body.x, y: body.y, z: body.z, yaw: -2.4, crouched: body.crouched })]);

describe("cliente FPS", () => {
  it("move imediatamente e corrige a posição com entradas ainda não confirmadas", () => {
    const sync = new FpsSync("self", 0);
    const spawn = ACTIVE_MAP.spawns[0];
    const origin = initialBody(spawn.x, spawn.z);
    sync.receive(self(origin, 0, 1), 100);
    const emit = vi.fn();
    const socket = { connected: true, emit } as unknown as Socket;
    sync.step(move, 0, socket); sync.step(move, 0, socket);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(sync.body.z).not.toBe(origin.z);
    const serverAfterFirst = stepBody(origin, move, ACTIVE_MAP);
    sync.receive(self(serverAfterFirst, 1, 2), 150);
    expect(sync.body).toEqual(stepBody(serverAfterFirst, move, ACTIVE_MAP));
  });

  it("mostra outro jogador a meio caminho entre estados recebidos", () => {
    const sync = new FpsSync("self", 0);
    const spawn = ACTIVE_MAP.spawns[0];
    const origin = initialBody(spawn.x, spawn.z);
    const first = self(origin, 0, 1);
    first.players.push(snapshotPlayer({ id: "friend", name: "Amigo", color: "#abc" }));
    const second = self(origin, 0, 2);
    second.players.push({ ...first.players[1], x: 10 });
    sync.receive(first, 100); sync.receive(second, 150);
    expect(sync.remotePlayer("friend", 225)?.x).toBe(5);
  });
});
