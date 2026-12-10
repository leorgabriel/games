import { miranteMap } from "./maps/mirante.js";

export type FpsMapId = "duna" | "vila" | "mirante";
export type FpsTeam = "ct" | "tr";
export const FPS_TEAMS: FpsTeam[] = ["ct", "tr"];

export type FpsBox = {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  /** "clip" colide mas não é desenhada (as paredes invisíveis em volta de um mapa com modelo próprio). */
  material: "sand" | "stone" | "clay" | "wood" | "sandstone" | "plaster" | "door" | "clip";
};

/** `y` é a altura do piso; sem ela o ponto fica no chão (0). */
export type FpsSpawn = { x: number; y?: number; z: number; yaw: number; team: FpsTeam };
export type FpsWaypoint = { x: number; y?: number; z: number };

export type FpsMap = {
  id: FpsMapId;
  name: string;
  halfSize: number;
  boxes: FpsBox[];
  /** Cada time nasce do seu lado: CT a uma ponta do mapa, TR na outra. */
  spawns: FpsSpawn[];
  waypoints: FpsWaypoint[];
  /** GLB com o visual do mapa. Quando existe, o cliente desenha o modelo e não as caixas. */
  model?: string;
  /** Quanto o modelo encolhe na horizontal, para acompanhar a colisão (ver `compact`). */
  modelScale?: number;
};

const box = (x: number, z: number, width: number, depth: number, height: number, material: FpsBox["material"], y = 0): FpsBox => ({ x, y, z, width, depth, height, material });

/** Três degraus de 0,45 m — abaixo do stepSize de 0,4572 m, então sobe-se andando. */
const stairs = (x: number, z: number, depth: number, material: FpsBox["material"], facing: 1 | -1 = 1): FpsBox[] =>
  [0.45, 0.9, 1.35].map((height, index) => box(x + facing * index * 1.4, z, 1.4, depth, height, material));

/**
 * Duna — mapa de deserto com um corredor central (mid) com passagem estreita no meio, um corredor longo a leste,
 * um túnel coberto a oeste e dois pátios com plataformas acessíveis por escada.
 *
 * Geometria só de caixas alinhadas aos eixos, como o resto do motor espera. As escadas
 * são caixas empilhadas com degrau menor que FPS_PHYSICS.stepSize, e as plataformas a
 * 1,35 m só são alcançáveis por elas ou pulando nos engradados.
 */
const dunaPlan: FpsMap = {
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
  // Terroristas a sudoeste, contraterroristas a nordeste; os do meio seguem o lado em que estão.
  spawns: ([
    { x: -36, z: 38, yaw: -2.4 }, { x: -30, z: 40, yaw: -2.2 }, { x: -40, z: 30, yaw: -2.6 },
    { x: 36, z: -38, yaw: 0.7 }, { x: 30, z: -40, yaw: 0.9 }, { x: 40, z: -30, yaw: 0.5 },
    { x: 30, z: -24, yaw: 1.2 }, { x: -30, z: 24, yaw: -1.9 },
    { x: 0, z: -22, yaw: 3.14 }, { x: 0, z: 22, yaw: 0 },
    { x: 27, z: 30, yaw: 2.4 }, { x: -27, z: -30, yaw: -0.7 },
    { x: 41, z: 20, yaw: 2.9 }, { x: -41, z: -20, yaw: -0.2 },
  ] as const).map((spawn) => ({ ...spawn, team: spawn.x - spawn.z > 0 ? "ct" as const : "tr" as const })),
  // Rota dos bots, conferida trecho a trecho (caminho reto livre na altura do joelho):
  // base TR, oeste, pátio B (com desvio ao canto sudoeste), mid pela passagem estreita,
  // contorno a leste até a base CT e volta pelo leste e pelo sul. Pontos repetidos são o retorno.
  waypoints: [
    { x: -34, z: 39 }, { x: -41, z: 39 }, { x: -41, z: 30 }, { x: -38, z: 8 }, { x: -37, z: -4.1 }, { x: -24, z: -4.1 },
    { x: -19, z: -12 }, { x: -19, z: -24 }, { x: -30, z: -31 }, { x: -41, z: -30 }, { x: -30, z: -31 }, { x: -12, z: -30 },
    { x: -5, z: -31 }, { x: -4, z: -24 }, { x: 0, z: -8 }, { x: 3.5, z: -3 }, { x: 3.5, z: 3 }, { x: 0, z: 8 },
    { x: 4, z: 24 }, { x: 4, z: 31 }, { x: 14, z: 31 }, { x: 14, z: 4 }, { x: 27, z: 4 }, { x: 40, z: -2 },
    { x: 42, z: -20 }, { x: 40, z: -30 }, { x: 41, z: -38 }, { x: 36, z: -38 }, { x: 41, z: -38 }, { x: 40, z: -30 },
    { x: 42, z: -20 }, { x: 40, z: -2 }, { x: 27, z: 4 }, { x: 14, z: 4 }, { x: 14, z: 31 }, { x: 0, z: 31 },
    { x: -12, z: 38 }, { x: -19, z: 38 },
  ],
};

const arch = (x: number, z: number, width: number, depth: number, along: "x" | "z"): FpsBox[] => {
  // Dois pilares e uma verga a 3,4 m: passa-se por baixo, como nos portões de vila.
  const pillar = 1.2;
  return along === "x"
    ? [box(x - width / 2 + pillar / 2, z, pillar, depth, 5, "sandstone"), box(x + width / 2 - pillar / 2, z, pillar, depth, 5, "sandstone"), box(x, z, width, depth, 1.2, "sandstone", 3.4)]
    : [box(x, z - width / 2 + pillar / 2, depth, pillar, 5, "sandstone"), box(x, z + width / 2 - pillar / 2, depth, pillar, 5, "sandstone"), box(x, z, depth, width, 1.2, "sandstone", 3.4)];
};

/**
 * Vila — cidadezinha de deserto, planta própria. TR nasce ao sul, CT ao norte.
 * Três rotas ligam os lados: o corredor longo a leste (com portão de madeira), a rua do meio
 * (com portas duplas no centro) e o túnel coberto a oeste. Dois pátios de objetivo:
 * A a nordeste, com plataforma, e B a noroeste, com plataforma no canto. Do meio saem dois
 * atalhos: um para A (leste) e outro para B (oeste).
 * Tudo em caixas alinhadas aos eixos; degraus menores que FPS_PHYSICS.stepSize.
 */
const vilaPlan: FpsMap = {
  id: "vila",
  name: "Vila",
  halfSize: 48,
  boxes: [
    // --- muralha externa ---
    box(0, -48, 96, 2, 8, "sandstone"), box(0, 48, 96, 2, 8, "sandstone"),
    box(-48, 0, 2, 96, 8, "sandstone"), box(48, 0, 2, 96, 8, "sandstone"),

    // --- quarteirões maciços entre as rotas ---
    box(-19.6, 12.5, 26, 34, 7, "plaster"),   // entre o túnel e o meio
    box(19.5, 12, 26, 41, 7, "plaster"),      // entre o meio e o longo
    box(-11.5, -21.4, 10, 16, 7, "plaster"),  // entre o meio e B
    box(11.6, -25.4, 10, 9, 7, "plaster"),    // entre o meio e A

    // --- rua do meio, com portas duplas no centro ---
    box(-6, 12, 1.5, 36, 6, "plaster"), box(-6, -20, 1.5, 16, 6, "plaster"),   // vão z -12..-6 para B
    box(6, 10, 1.5, 40, 6, "plaster"), box(6, -24, 1.5, 8, 6, "plaster"),      // vão z -20..-10 para A
    box(-3.1, 8, 4.25, 0.4, 3.4, "door"), box(3.1, 8, 4.25, 0.4, 3.4, "door"), // portas, fresta de 2 m
    box(0, 8, 10.5, 0.8, 1.2, "sandstone", 3.4),                               // verga das portas
    box(-3, 20, 2, 2, 1, "wood"), box(-3, -2, 2.5, 2.5, 1.1, "wood"), box(3.2, -24, 2.4, 2.4, 1.6, "wood"),

    // --- atalho do meio para A ---
    box(12, -20.75, 12, 1.5, 6, "plaster"), box(19.5, -9.25, 27, 1.5, 6, "plaster"),
    // --- atalho do meio para B ---
    box(-12, -12.75, 12, 1.5, 6, "plaster"), box(-20, -5.25, 28, 1.5, 6, "plaster"),

    // --- corredor longo (leste), do sul até A, com portão de madeira ---
    box(33, 12.5, 1.5, 43, 6, "plaster"),                                      // z -9..34; vão ao sul para o TR
    box(37.5, 20, 4, 0.4, 3.4, "door"), box(43.5, 20, 4, 0.4, 3.4, "door"),    // portão, fresta de 2 m
    box(40.4, 20, 13.2, 0.8, 1.2, "sandstone", 3.4),
    box(44.5, 2, 3, 3, 1.5, "wood"), box(36.5, -3, 3, 3, 1, "wood"), box(45, 32, 2.5, 2.5, 1.2, "wood"),

    // --- pátio A (nordeste) ---
    box(17.25, -25.4, 1.5, 9.3, 6, "plaster"),                                 // muro oeste; aberto ao CT ao sul dele
    box(36, -38, 14, 12, 1.35, "sandstone"), ...stairs(27.6, -38, 12, "sandstone"),
    box(26, -30, 3, 3, 1.5, "wood"), box(30.5, -18.5, 2.6, 2.6, 1, "wood"), box(44, -24, 3, 3, 1.5, "wood"),
    box(40, -14, 2.4, 2.4, 0.9, "wood"),

    // --- túnel coberto (oeste), do sul até B ---
    box(-33.25, 14.4, 1.5, 39, 5, "clay"),                                     // z -5..34; vão ao sul para o TR
    box(-40.6, 18, 13.5, 26, 1, "stone", 3.4),                                 // teto
    box(-44, 12, 2.5, 2.5, 1, "wood"), box(-36, 26, 2.2, 2.2, 1.2, "wood"),

    // --- pátio B (noroeste) ---
    box(-17.25, -21.4, 1.5, 17.3, 6, "plaster"),                               // muro leste; aberto ao CT ao sul dele
    box(-42, -42, 10, 8, 1.35, "sandstone"), ...stairs(-34.2, -42, 8, "sandstone", -1),
    box(-28, -22, 3, 3, 1.5, "wood"), box(-26, -44, 2.6, 2.6, 1, "wood"), box(-44, -24, 3, 3, 1.2, "wood"),

    // --- base CT (norte) e base TR (sul) ---
    box(-11.5, -31, 11, 1.5, 5, "plaster"), box(11.5, -31, 11, 1.5, 5, "plaster"),
    box(0, -44.5, 6, 1.5, 2, "sandstone"),
    box(0, 44, 6, 1.5, 2, "sandstone"), box(12, 38, 3, 3, 1.2, "wood"), box(-14, 44, 4, 2, 1.6, "wood"),

    // --- arcos de entrada das rotas (decoram e dão cobertura) ---
    ...arch(-40.6, 36, 13.5, 1.2, "x"),  // boca do túnel
    ...arch(40.4, 36, 13.2, 1.2, "x"),   // boca do longo
  ],
  spawns: [
    ...[[-6, 42], [6, 42], [-18, 42], [18, 42], [0, 38], [-26, 44], [26, 44]].map(([x, z]) => ({ x, z, yaw: 0, team: "tr" as const })),
    ...[[-8, -42], [8, -42], [-4, -38], [4, -38], [-14, -40], [14, -40], [0, -36]].map(([x, z]) => ({ x, z, yaw: Math.PI, team: "ct" as const })),
  ],
  // Um circuito fechado: base TR, longo, A, base CT, B, túnel, meio e atalho de A de volta ao longo.
  waypoints: [
    { x: 0, z: 41.4 }, { x: 40.5, z: 41.4 }, { x: 40.5, z: 14 }, { x: 40.5, z: -8 }, { x: 25, z: -16 },
    { x: 22, z: -36 }, { x: 0, z: -40 }, { x: -22, z: -38 }, { x: -36, z: -30 }, { x: -40, z: -6 },
    { x: -40, z: 38 }, { x: -12, z: 40 }, { x: 0, z: 28 }, { x: 0, z: 4 }, { x: 0, z: -14 },
    { x: 12, z: -15 }, { x: 25, z: -16 }, { x: 40.5, z: -8 }, { x: 40.5, z: 14 }, { x: 40.5, z: 41.4 },
  ],
};

/**
 * Encolhe a planta na horizontal, para partidas pequenas (2x2) se encontrarem logo. As
 * alturas ficam como estão: paredes, degraus e caixotes continuam do tamanho de gente.
 */
function compact(map: FpsMap, factor: number): FpsMap {
  const flat = <T extends { x: number; z: number }>(item: T): T => ({ ...item, x: item.x * factor, z: item.z * factor });
  return {
    ...map,
    halfSize: map.halfSize * factor,
    boxes: map.boxes.map((item) => ({ ...flat(item), width: item.width * factor, depth: item.depth * factor })),
    spawns: map.spawns.map(flat),
    waypoints: map.waypoints.map(flat),
    ...(map.model ? { modelScale: factor } : {}),
  };
}

export const dunaMap: FpsMap = compact(dunaPlan, 0.65);
export const vilaMap: FpsMap = compact(vilaPlan, 0.65);

/** No mapa encolhido um ponto da rota ficava atrás de um caixote: recua 60 cm dele. */
const mirantePlan: FpsMap = { ...miranteMap, waypoints: miranteMap.waypoints.map((point, index) => (index === 11 ? { ...point, z: point.z - 0.6 } : point)) };

export const fpsMaps: Record<FpsMapId, FpsMap> = { duna: dunaMap, vila: vilaMap, mirante: compact(mirantePlan, 0.75) };
export const FPS_MAP_IDS = Object.keys(fpsMaps) as FpsMapId[];
export const fpsMap = (id: unknown): FpsMap => fpsMaps[id as FpsMapId] ?? dunaMap;

/** Mapa padrão (testes e ferramentas); a partida usa o mapa escolhido na sala. */
export const ACTIVE_MAP: FpsMap = dunaMap;
