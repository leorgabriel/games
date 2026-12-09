import { describe, expect, it, vi } from "vitest";
import type { Socket } from "socket.io-client";
import { patioMap } from "../../../../games/fps/shared/map";
import { initialBody, stepBody } from "../../../../games/fps/shared/movement";
import type { FpsSnapshot } from "../../../../games/fps/shared/types";
import { FpsSync } from "./FpsSync";

const move = { forward: 1, right: 0, yaw: -2.4, jump: false, crouch: false, walk: false };
const self = (body: ReturnType<typeof initialBody>, lastSeq: number, tick: number): FpsSnapshot => ({ tick, at: tick * 50,
  self: { body, lastSeq },combat:{health:100,alive:true,protectedUntil:0,weapon:"rifle",ammo:{pistol:{magazine:12,reserve:48},smg:{magazine:30,reserve:120},rifle:{magazine:30,reserve:90},shotgun:{magazine:8,reserve:32},sniper:{magazine:5,reserve:20}},deaths:0,kills:0}, players: [{ id: "self", name: "Eu", color: "#fff", connected: true,
    x: body.x, y: body.y, z: body.z, yaw: -2.4, pitch: 0, crouched: body.crouched,health:100,alive:true,protectedUntil:0,weapon:"rifle",kills:0,deaths:0,headshots:0,shots:0,hits:0 }] });

describe("cliente FPS", () => {
  it("move imediatamente e corrige a posição com entradas ainda não confirmadas", () => {
    const sync = new FpsSync("self", 0);
    const spawn = patioMap.spawns[0]; const origin = initialBody(spawn.x, spawn.z);
    sync.receive(self(origin, 0, 1), 100);
    const emit = vi.fn(); const socket = { connected: true, emit } as unknown as Socket;
    sync.step(move, 0, socket); sync.step(move, 0, socket);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(sync.body.z).toBeGreaterThan(origin.z);
    const serverAfterFirst = stepBody(origin, move, patioMap);
    sync.receive(self(serverAfterFirst, 1, 2), 150);
    expect(sync.body).toEqual(stepBody(serverAfterFirst, move, patioMap));
  });

  it("mostra outro jogador a meio caminho entre estados recebidos", () => {
    const sync = new FpsSync("self", 0); const spawn = patioMap.spawns[0]; const origin = initialBody(spawn.x, spawn.z);
    const first = self(origin, 0, 1); first.players.push({ id: "friend", name: "Amigo", color: "#abc", connected: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, crouched: false,health:100,alive:true,protectedUntil:0,weapon:"rifle",kills:0,deaths:0,headshots:0,shots:0,hits:0 });
    const second = self(origin, 0, 2); second.players.push({ ...first.players[1], x: 10 });
    sync.receive(first, 100); sync.receive(second, 150);
    expect(sync.remotePlayer("friend", 225)?.x).toBe(5);
  });
});
