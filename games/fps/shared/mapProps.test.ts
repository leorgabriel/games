import { describe, expect, it } from "vitest";
import { FPS_PROP_MODELS, fpsMaps, type FpsBox, type FpsMap, type FpsProp } from "./map";

/** Distância horizontal do ponto até o retângulo da caixa (0 se estiver dentro). */
const boxDistance = (box: FpsBox, x: number, z: number) => {
  const dx = Math.max(Math.abs(x - box.x) - box.width / 2, 0);
  const dz = Math.max(Math.abs(z - box.z) - box.depth / 2, 0);
  return Math.hypot(dx, dz);
};
const segmentDistance = (x: number, z: number, a: { x: number; z: number }, b: { x: number; z: number }) => {
  const lx = b.x - a.x, lz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * lx + (z - a.z) * lz) / (lx * lx + lz * lz || 1)));
  return Math.hypot(x - a.x - t * lx, z - a.z - t * lz);
};
/** Raio do círculo que cobre o prop no chão; o cano usa a escala como altura, não como tamanho. */
const radius = (prop: FpsProp) => {
  const size = FPS_PROP_MODELS[prop.model];
  return Math.max(size.halfX, size.halfZ) * (prop.model === "pipe" ? 1 : prop.scale ?? 1);
};
/** Toldos ficam acima da cabeça (passa-se por baixo); só contam as peças no chão. */
const grounded = (map: FpsMap) => (map.props ?? []).filter((prop) => prop.model !== "awning");

describe.each([fpsMaps.duna, fpsMaps.vila])("props visuais de $name", (map) => {
  const walls = map.boxes.filter((box) => box.material !== "clip");

  it("usam modelos conhecidos e ficam dentro da muralha", () => {
    expect(map.props?.length).toBeGreaterThan(10);
    for (const prop of map.props ?? []) {
      expect(FPS_PROP_MODELS[prop.model], prop.model).toBeDefined();
      expect(Math.abs(prop.x)).toBeLessThan(map.halfSize);
      expect(Math.abs(prop.z)).toBeLessThan(map.halfSize);
    }
  });

  it("ficam encostados numa parede ou caixa, sem afundar nela", () => {
    for (const prop of map.props ?? []) {
      const size = FPS_PROP_MODELS[prop.model], scale = prop.model === "pipe" ? 1 : prop.scale ?? 1;
      const nearest = Math.min(...walls.filter((box) => box.y < prop.y + 0.3 && box.y + box.height > prop.y + 0.1).map((box) => boxDistance(box, prop.x, prop.z)));
      expect(nearest, `${prop.model} em ${prop.x.toFixed(1)}, ${prop.z.toFixed(1)}`).toBeLessThan(Math.max(size.halfX, size.halfZ) * scale + 0.1);
      expect(nearest, `${prop.model} em ${prop.x.toFixed(1)}, ${prop.z.toFixed(1)}`).toBeGreaterThan(Math.min(size.halfX, size.halfZ) * scale - 0.02);
      // Sai no máximo ~1 m da parede.
      expect(nearest + Math.min(size.halfX, size.halfZ) * scale).toBeLessThan(1.05);
    }
  });

  it("os que pousam acima do chão têm uma plataforma embaixo", () => {
    for (const prop of grounded(map).filter((item) => item.y > 0.3 && item.model !== "plasticCrate")) {
      const support = walls.find((box) => Math.abs(box.y + box.height - prop.y) < 0.01 && boxDistance(box, prop.x, prop.z) === 0);
      expect(support, `${prop.model} em ${prop.x.toFixed(1)}, ${prop.z.toFixed(1)}`).toBeDefined();
    }
  });

  it("não ficam no caminho dos bots nem em cima dos pontos de surgimento", () => {
    const points = map.waypoints;
    for (const prop of grounded(map)) {
      const clearance = radius(prop) + 0.45;
      for (let i = 1; i < points.length; i++) {
        expect(segmentDistance(prop.x, prop.z, points[i - 1], points[i]), `${prop.model} perto do trecho ${i}`).toBeGreaterThan(clearance);
      }
      for (const spawn of map.spawns) expect(Math.hypot(spawn.x - prop.x, spawn.z - prop.z)).toBeGreaterThan(radius(prop) + 0.6);
    }
  });

  it("toldos ficam acima da cabeça", () => {
    for (const prop of (map.props ?? []).filter((item) => item.model === "awning")) expect(prop.y).toBeGreaterThan(2.3);
  });
});
