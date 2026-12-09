export type FpsBox = {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  material: "sand" | "stone" | "clay" | "wood";
};

export type FpsMap = {
  id: "patio";
  name: string;
  halfSize: number;
  boxes: FpsBox[];
  spawns: { x: number; z: number; yaw: number }[];
  waypoints: { x: number; z: number }[];
};

const box = (x: number, z: number, width: number, depth: number, height: number, material: FpsBox["material"], y = 0): FpsBox => ({ x, y, z, width, depth, height, material });

/** Pátio original: quatro rotas externas, cobertura central e dois corredores transversais. */
export const patioMap: FpsMap = {
  id: "patio",
  name: "Pátio de Areia",
  halfSize: 32,
  boxes: [
    box(0, -32, 64, 2, 5, "stone"), box(0, 32, 64, 2, 5, "stone"),
    box(-32, 0, 2, 64, 5, "stone"), box(32, 0, 2, 64, 5, "stone"),
    box(-18, -14, 13, 2, 3.5, "clay"), box(18, -14, 13, 2, 3.5, "clay"),
    box(-18, 14, 13, 2, 3.5, "clay"), box(18, 14, 13, 2, 3.5, "clay"),
    box(-14, -23, 2, 8, 3, "sand"), box(14, -23, 2, 8, 3, "sand"),
    box(-14, 23, 2, 8, 3, "sand"), box(14, 23, 2, 8, 3, "sand"),
    box(-22, 0, 2, 12, 3.4, "stone"), box(22, 0, 2, 12, 3.4, "stone"),
    box(0, -18, 9, 2, 3.2, "clay"), box(0, 18, 9, 2, 3.2, "clay"),
    box(0, 0, 7, 7, 2.8, "sand"),
    box(-9, -7, 3.3, 3.3, 1.2, "wood"), box(9, 7, 3.3, 3.3, 1.2, "wood"),
    box(-8, 8, 2.5, 2.5, 1.05, "wood"), box(8, -8, 2.5, 2.5, 1.05, "wood"),
    box(-26, -22, 3, 3, 1.3, "wood"), box(26, 22, 3, 3, 1.3, "wood"),
    box(25, -9, 3, 3, 1.3, "wood"), box(-25, 9, 3, 3, 1.3, "wood"),
  ],
  spawns: [
    { x: -26, z: -26, yaw: -2.4 }, { x: -22, z: -24, yaw: 1.1 }, { x: 26, z: 26, yaw: 0.7 },
    { x: 26, z: -26, yaw: 2.4 }, { x: -26, z: 26, yaw: -0.7 },
    { x: -25, z: -2, yaw: -1.57 }, { x: 25, z: 2, yaw: 1.57 },
    { x: -6, z: -26, yaw: 3.14 }, { x: 6, z: 26, yaw: 0 },
    { x: -21, z: 20, yaw: -0.7 }, { x: 21, z: -20, yaw: 2.4 },
    { x: -5, z: 20, yaw: 0 }, { x: 5, z: -20, yaw: 3.14 },
  ],
  waypoints: [
    { x: -27, z: -27 }, { x: -6, z: -27 }, { x: 27, z: -27 }, { x: 27, z: -4 },
    { x: 27, z: 27 }, { x: 6, z: 27 }, { x: -27, z: 27 }, { x: -27, z: 4 },
    { x: -12, z: -12 }, { x: 12, z: -12 }, { x: 12, z: 12 }, { x: -12, z: 12 },
  ],
};

export const fpsMaps = { patio: patioMap } as const;
