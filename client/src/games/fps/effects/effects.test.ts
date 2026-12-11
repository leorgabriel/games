import { describe, expect, it } from "vitest";
import { fallDirection, fallPose, flinchAmount, FALL_MS } from "../characterModel";
import { HitmarkerState } from "./hitmarker";
import { impactKind } from "./impacts";
import { SlotPool } from "./pool";

describe("SlotPool", () => {
  it("usa vagas livres antes de reciclar", () => {
    const pool = new SlotPool(3);
    expect([pool.acquire(0, 100), pool.acquire(1, 100), pool.acquire(2, 100)].sort()).toEqual([0, 1, 2]);
    expect(pool.sweep(50)).toBe(3);
  });

  it("com tudo ocupado recicla a mais antiga", () => {
    const pool = new SlotPool(3);
    const first = pool.acquire(0, 1000);
    pool.acquire(10, 1000); pool.acquire(20, 1000);
    expect(pool.acquire(30, 1000)).toBe(first);
    expect(pool.born[first]).toBe(30);
  });

  it("reaproveita a vaga que expirou e calcula o progresso", () => {
    const pool = new SlotPool(2);
    const a = pool.acquire(0, 100);
    pool.acquire(0, 1000);
    expect(pool.alive(a, 150)).toBe(false);
    expect(pool.acquire(150, 100)).toBe(a);
    expect(pool.progress(a, 200)).toBeCloseTo(0.5);
    expect(pool.sweep(300)).toBe(1);
  });
});

describe("HitmarkerState", () => {
  it("previsão não apaga confirmação visível", () => {
    const state = new HitmarkerState();
    expect(state.trigger("kill", 0)).toBe("kill");
    expect(state.trigger("provisional", 50)).toBeNull();
    expect(state.trigger("body", 100)).toBeNull();
    expect(state.current(100)).toBe("kill");
  });

  it("confirmação substitui a previsão e acerto mais forte sobe de nível", () => {
    const state = new HitmarkerState();
    state.trigger("provisional", 0);
    expect(state.trigger("body", 20)).toBe("body");
    expect(state.trigger("head", 40)).toBe("head");
    expect(state.trigger("body", 2000)).toBe("body"); // o anterior já sumiu
  });

  it("apaga depois da duração", () => {
    const state = new HitmarkerState();
    state.trigger("body", 0);
    expect(state.current(10)).toBe("body");
    expect(state.current(1000)).toBeNull();
    expect(HitmarkerState.confirmed(true, false)).toBe("head");
    expect(HitmarkerState.confirmed(true, true)).toBe("kill");
    expect(HitmarkerState.confirmed(false, false)).toBe("body");
  });
});

describe("queda da morte e tranco", () => {
  it("tiro de frente derruba para trás e pelas costas para a frente", () => {
    // yaw 0: olha para -Z. Bala vindo de frente viaja para +Z.
    expect(fallDirection(0, { x: 0, z: 1 })).toBe(1);
    expect(fallDirection(0, { x: 0, z: -1 })).toBe(-1);
    // yaw 90°: olha para -X.
    expect(fallDirection(Math.PI / 2, { x: 1, z: 0 })).toBe(1);
    expect(fallDirection(Math.PI / 2, { x: -1, z: 0 })).toBe(-1);
  });

  it("começa de pé, termina deitado e não passa de 90°", () => {
    const out = { tilt: 0, buckle: 0, lift: 0 };
    expect(fallPose(0, 1, out).tilt).toBe(0);
    expect(fallPose(FALL_MS * 0.35, 1, out).buckle).toBeCloseTo(1);
    expect(fallPose(FALL_MS, 1, out).tilt).toBeCloseTo(Math.PI / 2);
    expect(fallPose(FALL_MS * 5, -1, out).tilt).toBeCloseTo(-Math.PI / 2);
    let last = 0;
    for (let t = 0; t <= FALL_MS; t += 50) { const tilt = fallPose(t, 1, out).tilt; expect(tilt).toBeGreaterThanOrEqual(last); last = tilt; }
  });

  it("tranco some em 150 ms", () => {
    expect(flinchAmount(0)).toBe(0);
    expect(flinchAmount(25)).toBeCloseTo(1);
    expect(flinchAmount(149)).toBeGreaterThan(0);
    expect(flinchAmount(150)).toBe(0);
  });
});

describe("impactKind", () => {
  it("metal faísca, paredes levantam pó, corpo e clip não têm impacto", () => {
    expect(impactKind("door")).toBe("spark");
    expect(impactKind("sand")).toBe("dust");
    expect(impactKind("ground")).toBe("dust");
    expect(impactKind("player")).toBeNull();
    expect(impactKind("clip")).toBeNull();
    expect(impactKind(null)).toBeNull();
  });
});
