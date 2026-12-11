import type { FpsBox, FpsMap } from "./map.js";

/**
 * Índice espacial das caixas do mapa. Os mapas feitos à mão têm dezenas de caixas e são
 * varridos inteiros; um mapa convertido de modelo 3D tem milhares, e aí cada consulta olha
 * só as células de uma grade de CELL metros no plano XZ.
 */
const CELL = 2;
const SMALL_MAP = 150;

type Grid = { minX: number; minZ: number; columns: number; rows: number; cells: number[][]; stamp: Uint32Array; mark: number };
const grids = new WeakMap<FpsMap, Grid>();

function gridOf(map: FpsMap): Grid {
  let grid = grids.get(map);
  if (grid) return grid;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const box of map.boxes) {
    minX = Math.min(minX, box.x - box.width / 2); maxX = Math.max(maxX, box.x + box.width / 2);
    minZ = Math.min(minZ, box.z - box.depth / 2); maxZ = Math.max(maxZ, box.z + box.depth / 2);
  }
  const columns = Math.max(1, Math.ceil((maxX - minX) / CELL)), rows = Math.max(1, Math.ceil((maxZ - minZ) / CELL));
  const cells: number[][] = Array.from({ length: columns * rows }, () => []);
  map.boxes.forEach((box, index) => {
    const c0 = Math.max(0, Math.floor((box.x - box.width / 2 - minX) / CELL)), c1 = Math.min(columns - 1, Math.floor((box.x + box.width / 2 - minX) / CELL));
    const r0 = Math.max(0, Math.floor((box.z - box.depth / 2 - minZ) / CELL)), r1 = Math.min(rows - 1, Math.floor((box.z + box.depth / 2 - minZ) / CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells[r * columns + c].push(index);
  });
  grid = { minX, minZ, columns, rows, cells, stamp: new Uint32Array(map.boxes.length), mark: 0 };
  grids.set(map, grid);
  return grid;
}

/** Marca nova para deduplicar caixas que ocupam várias células. */
function nextMark(grid: Grid): number {
  if (++grid.mark >= 0xffffffff) { grid.stamp.fill(0); grid.mark = 1; }
  return grid.mark;
}

/** Caixas que podem tocar o retângulo [minX, maxX] × [minZ, maxZ]. */
export function boxesInRect(map: FpsMap, minX: number, maxX: number, minZ: number, maxZ: number, out: FpsBox[] = []): FpsBox[] {
  if (map.boxes.length <= SMALL_MAP) return map.boxes;
  const grid = gridOf(map), mark = nextMark(grid);
  out.length = 0;
  const c0 = Math.max(0, Math.floor((minX - grid.minX) / CELL)), c1 = Math.min(grid.columns - 1, Math.floor((maxX - grid.minX) / CELL));
  const r0 = Math.max(0, Math.floor((minZ - grid.minZ) / CELL)), r1 = Math.min(grid.rows - 1, Math.floor((maxZ - grid.minZ) / CELL));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    for (const index of grid.cells[r * grid.columns + c]) {
      if (grid.stamp[index] === mark) continue;
      grid.stamp[index] = mark; out.push(map.boxes[index]);
    }
  }
  return out;
}

/** Vista reaproveitada por mapa: `mapNear` não cria objeto nem lista a cada passo de movimento. */
const nearViews = new WeakMap<FpsMap, FpsMap>();

/**
 * O mapa só com as caixas perto de (x, z): para os vários testes de um passo de movimento.
 * Devolve sempre a mesma vista (reescrita a cada chamada): use-a antes da próxima chamada.
 */
export function mapNear(map: FpsMap, x: number, z: number, margin: number): FpsMap {
  if (map.boxes.length <= SMALL_MAP) return map;
  let view = nearViews.get(map);
  if (!view) { view = { ...map, boxes: [] }; nearViews.set(map, view); }
  boxesInRect(map, x - margin, x + margin, z - margin, z + margin, view.boxes);
  return view;
}

/**
 * Caixas cujas células o segmento cruza no plano XZ (percorre a grade como um DDA), na
 * ordem do percurso. Serve para tiros e linhas de visão.
 */
export function boxesAlongSegment(map: FpsMap, x0: number, z0: number, x1: number, z1: number): FpsBox[] {
  if (map.boxes.length <= SMALL_MAP) return map.boxes;
  const grid = gridOf(map), mark = nextMark(grid), out: FpsBox[] = [];
  const fx = (x0 - grid.minX) / CELL, fz = (z0 - grid.minZ) / CELL, tx = (x1 - grid.minX) / CELL, tz = (z1 - grid.minZ) / CELL;
  let c = Math.floor(fx), r = Math.floor(fz);
  const endC = Math.floor(tx), endR = Math.floor(tz);
  const dx = tx - fx, dz = tz - fz;
  const stepC = dx > 0 ? 1 : -1, stepR = dz > 0 ? 1 : -1;
  const deltaC = dx ? Math.abs(1 / dx) : Infinity, deltaR = dz ? Math.abs(1 / dz) : Infinity;
  let nextC = dx ? (dx > 0 ? c + 1 - fx : fx - c) * deltaC : Infinity;
  let nextR = dz ? (dz > 0 ? r + 1 - fz : fz - r) * deltaR : Infinity;
  const visit = (cc: number, rr: number) => {
    if (cc < 0 || rr < 0 || cc >= grid.columns || rr >= grid.rows) return;
    for (const index of grid.cells[rr * grid.columns + cc]) {
      if (grid.stamp[index] === mark) continue;
      grid.stamp[index] = mark; out.push(map.boxes[index]);
    }
  };
  const limit = Math.abs(endC - c) + Math.abs(endR - r) + 2;
  for (let n = 0; n <= limit; n++) {
    visit(c, r);
    if (c === endC && r === endR) break;
    if (nextC < nextR) { c += stepC; nextC += deltaC; } else { r += stepR; nextR += deltaR; }
  }
  return out;
}
