import { describe, expect, it } from "vitest";
import { initialBody, stepBody } from "./movement";
import { patioMap } from "./map";
import { interpolatePlayer, reconcileBody } from "./sync";
import type { FpsInputPacket, FpsSnapshotPlayer } from "./types";

const packet = (seq: number): FpsInputPacket => ({ seq, input: { forward: 1, right: 0, yaw: 0, jump: false, crouch: false, walk: false }, pitch: 0 });
const player = (yaw: number): FpsSnapshotPlayer => ({ id: "p", name: "Teste", color: "#fff", connected: true, x: 0, y: 0, z: 0, yaw, pitch: 0, crouched: false,health:100,alive:true,protectedUntil:0,weapon:"rifle",kills:0,deaths:0,headshots:0,shots:0,hits:0 });

describe("sincronização FPS", () => {
  it("reaplica só entradas posteriores à confirmação do servidor", () => {
    const spawn = patioMap.spawns[0];
    const afterOne = stepBody(initialBody(spawn.x, spawn.z), packet(1).input, patioMap);
    const expected = stepBody(stepBody(afterOne, packet(2).input, patioMap), packet(3).input, patioMap);
    const result = reconcileBody(afterOne, 1, [packet(1), packet(2), packet(3)]);
    expect(result.pending.map((item) => item.seq)).toEqual([2, 3]);
    expect(result.body).toEqual(expected);
  });

  it("interpola posição e percorre o menor arco de rotação", () => {
    const a = player(Math.PI - .1); const b = { ...player(-Math.PI + .1), x: 10 };
    const middle = interpolatePlayer(a, b, .5);
    expect(middle.x).toBe(5);
    expect(Math.abs(middle.yaw)).toBeCloseTo(Math.PI, 4);
  });
});
