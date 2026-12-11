import type { FpsBox, FpsMap } from "./map.js";
import { boxesAlongSegment } from "./mapIndex.js";
import type { FpsSurface, FpsVec3 } from "./types.js";

export type FpsWorldHit = { distance: number; point: FpsVec3; normal: FpsVec3; surface: FpsSurface; box?: FpsBox };

/**
 * Entrada do raio numa caixa alinhada aos eixos: distância e o eixo por onde entrou (com o
 * sinal da face). Devolve null quando não cruza dentro de `maxDistance` ou quando a origem
 * já está dentro da caixa (um tiro encostado na parede não "acerta" a face de trás).
 */
function enterBox(origin: FpsVec3, dir: FpsVec3, box: FpsBox, maxDistance: number): { distance: number; axis: 0 | 1 | 2; sign: number } | null {
  const low = [box.x - box.width / 2, box.y, box.z - box.depth / 2];
  const high = [box.x + box.width / 2, box.y + box.height, box.z + box.depth / 2];
  const o = [origin.x, origin.y, origin.z], d = [dir.x, dir.y, dir.z];
  let near = 0, far = maxDistance, axis: 0 | 1 | 2 = 0, sign = 0;
  for (let a = 0 as 0 | 1 | 2; a < 3; a = (a + 1) as 0 | 1 | 2) {
    if (Math.abs(d[a]) < 1e-8) { if (o[a] < low[a] || o[a] > high[a]) return null; continue; }
    let enter = (low[a] - o[a]) / d[a], exit = (high[a] - o[a]) / d[a];
    // Entrando pela face baixa a normal aponta para -eixo; pela alta, para +eixo.
    let faceSign = -1;
    if (enter > exit) { [enter, exit] = [exit, enter]; faceSign = 1; }
    if (enter > near) { near = enter; axis = a; sign = faceSign; }
    far = Math.min(far, exit);
    if (near > far) return null;
  }
  if (sign === 0 || near > maxDistance) return null;
  return { distance: near, axis, sign };
}

/**
 * Primeiro ponto em que o raio toca o mapa (caixas ou chão), com a normal da face e o
 * material. Serve ao servidor (onde a bala parou, para o evento `shot`) e ao cliente
 * (traçado e efeitos previstos). `dir` precisa ser unitário.
 */
export function raycastWorld(map: FpsMap, origin: FpsVec3, dir: FpsVec3, maxDistance: number): FpsWorldHit | null {
  let best: FpsWorldHit | null = null;
  const along = boxesAlongSegment(map, origin.x, origin.z, origin.x + dir.x * maxDistance, origin.z + dir.z * maxDistance);
  for (const box of along) {
    const hit = enterBox(origin, dir, box, best ? best.distance : maxDistance);
    if (!hit) continue;
    const normal = { x: 0, y: 0, z: 0 };
    normal[(["x", "y", "z"] as const)[hit.axis]] = hit.sign;
    best = { distance: hit.distance, normal, surface: box.material, box,
      point: { x: origin.x + dir.x * hit.distance, y: origin.y + dir.y * hit.distance, z: origin.z + dir.z * hit.distance } };
  }
  if (dir.y < -1e-6 && origin.y > 0) {
    const distance = -origin.y / dir.y;
    if (distance <= (best ? best.distance : maxDistance)) {
      best = { distance, normal: { x: 0, y: 1, z: 0 }, surface: "ground",
        point: { x: origin.x + dir.x * distance, y: 0, z: origin.z + dir.z * distance } };
    }
  }
  return best;
}
