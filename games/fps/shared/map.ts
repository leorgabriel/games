export type FpsMapId = "duna";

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
  id: FpsMapId;
  name: string;
  halfSize: number;
  boxes: FpsBox[];
  spawns: { x: number; z: number; yaw: number }[];
  waypoints: { x: number; z: number }[];
};

const box = (x: number, z: number, width: number, depth: number, height: number, material: FpsBox["material"], y = 0): FpsBox => ({ x, y, z, width, depth, height, material });

/** Três degraus de 0,45 m — abaixo do stepSize de 0,4572 m, então sobe-se andando. */
const stairs = (x: number, z: number, depth: number, material: FpsBox["material"], facing: 1 | -1 = 1): FpsBox[] =>
  [0.45, 0.9, 1.35].map((height, index) => box(x + facing * index * 1.4, z, 1.4, depth, height, material));

/**
 * Duna — mapa inspirado na arquitetura dos mapas de deserto do Counter-Strike:
 * um corredor central (mid) com passagem estreita no meio, um corredor longo a leste,
 * um túnel coberto a oeste e dois pátios com plataformas acessíveis por escada.
 *
 * Geometria só de caixas alinhadas aos eixos, como o resto do motor espera. As escadas
 * são caixas empilhadas com degrau menor que FPS_PHYSICS.stepSize, e as plataformas a
 * 1,35 m só são alcançáveis por elas ou pulando nos engradados.
 */
export const dunaMap: FpsMap = {
  id: "duna",
  name: "Duna",
  halfSize: 45,
  boxes: [
    // --- muralha externa ---
    box(0, -45, 90, 2, 8, "stone"), box(0, 45, 90, 2, 8, "stone"),
    box(-45, 0, 2, 90, 8, "stone"), box(45, 0, 2, 90, 8, "stone"),

    // --- corredor central (mid), com a passagem estreita no meio ---
    box(-8, -16, 1.5, 24, 6, "clay"), box(-8, 16, 1.5, 24, 6, "clay"),
    box(8, -16, 1.5, 24, 6, "clay"), box(8, 16, 1.5, 24, 6, "clay"),
    // batentes da passagem, deixando duas aberturas de 3 m
    box(-8, -2.2, 1.5, 2.5, 6, "stone"), box(-8, 2.2, 1.5, 2.5, 6, "stone"),
    box(8, -2.2, 1.5, 2.5, 6, "stone"), box(8, 2.2, 1.5, 2.5, 6, "stone"),
    // cobertura baixa no centro do mid: obriga a agachar para passar por cima
    box(0, 0, 4, 4, 1.2, "wood"),

    // --- pátio A (nordeste): plataforma alta com escada ---
    box(32, -8, 12, 10, 1.35, "stone"),
    ...stairs(23.2, -8, 10, "stone"),
    box(26, -15, 12, 1.5, 5, "clay"), // parede norte do pátio A
    box(38, -20, 1.5, 12, 5, "clay"),
    box(27, 1, 3, 3, 0.9, "wood"), box(35, 3, 3, 3, 0.9, "wood"),
    box(30, -2, 2.6, 2.6, 0.45, "wood"), // engradado baixo: degrau para os de 0,9 m

    // --- corredor longo (leste), do sul até o pátio A ---
    box(20, 22, 1.5, 30, 6, "clay"),
    box(34, 26, 1.5, 22, 6, "clay"),
    box(27, 37, 15, 1.5, 6, "clay"),
    box(24, 14, 3, 3, 0.9, "wood"), box(31, 18, 3, 3, 0.9, "wood"),

    // --- túnel coberto (oeste), do sul até o pátio B ---
    box(-20, 14, 1.5, 26, 5, "clay"), box(-32, 14, 1.5, 26, 5, "clay"),
    box(-26, 14, 12, 26, 1.2, "stone", 3.2), // teto do túnel
    box(-26, 27, 12, 1.5, 5, "clay"),

    // --- pátio B (noroeste): plataforma e engradados ---
    box(-32, -10, 11, 10, 1.35, "stone"),
    ...stairs(-24.0, -10, 10, "stone", -1),
    box(-26, -17, 12, 1.5, 5, "clay"),
    box(-38, -22, 1.5, 12, 5, "clay"),
    box(-28, -1, 3, 3, 0.9, "wood"), box(-34, 2, 3, 3, 0.9, "wood"),
    box(-30, -4, 2.6, 2.6, 0.45, "wood"),

    // --- base norte (nordeste) e base sul (sudoeste) ---
    box(30, -34, 16, 1.5, 5, "clay"), box(16, -30, 1.5, 12, 5, "clay"),
    box(-30, 34, 16, 1.5, 5, "clay"), box(-16, 30, 1.5, 12, 5, "clay"),

    // --- cobertura solta ---
    box(0, -28, 5, 2.5, 1.6, "wood"), box(0, 28, 5, 2.5, 1.6, "wood"),
    box(-12, -34, 3, 3, 0.9, "wood"), box(12, 34, 3, 3, 0.9, "wood"),
    box(14, -14, 2.6, 2.6, 0.9, "wood"), box(-14, 14, 2.6, 2.6, 0.9, "wood"),
    box(40, 8, 3, 3, 1.35, "stone"), box(-40, -8, 3, 3, 1.35, "stone"),
  ],
  spawns: [
    { x: -36, z: 38, yaw: -2.4 }, { x: -30, z: 40, yaw: -2.2 }, { x: -40, z: 30, yaw: -2.6 },
    { x: 36, z: -38, yaw: 0.7 }, { x: 30, z: -40, yaw: 0.9 }, { x: 40, z: -30, yaw: 0.5 },
    { x: 30, z: -24, yaw: 1.2 }, { x: -30, z: 24, yaw: -1.9 },
    { x: 0, z: -22, yaw: 3.14 }, { x: 0, z: 22, yaw: 0 },
    { x: 27, z: 30, yaw: 2.4 }, { x: -27, z: -30, yaw: -0.7 },
    { x: 41, z: 20, yaw: 2.9 }, { x: -41, z: -20, yaw: -0.2 },
  ],
  waypoints: [
    { x: -34, z: 38 }, { x: -26, z: 23 }, { x: -26, z: 6 }, { x: -24, z: -2 },
    { x: -26, z: -24 }, { x: -12, z: -30 }, { x: 0, z: -22 }, { x: 0, z: -8 },
    { x: 0, z: 8 }, { x: 0, z: 22 }, { x: 14, z: 30 }, { x: 27, z: 30 },
    { x: 27, z: 12 }, { x: 30, z: -2 }, { x: 30, z: -22 }, { x: 36, z: -36 },
  ],
};

export const fpsMaps = { duna: dunaMap } as const;

/** Mapa em uso. Centraliza a troca: o resto do código importa só isto. */
export const ACTIVE_MAP: FpsMap = dunaMap;
