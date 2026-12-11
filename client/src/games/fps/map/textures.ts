import * as THREE from "three";
import { mapSurface, type MapSurface, type MapSurfaceName } from "../mapTextures";

/**
 * Texturas PBR dos mapas (CC0, ambientCG; ver client/public/textures/fps/CREDITS.md), carregadas
 * uma vez por sessão e reaproveitadas entre partidas. Cada superfície tem cor, normal e um "ORM"
 * (R = oclusão, G = rugosidade). Se o download falhar, cai nas texturas pintadas de mapTextures.ts
 * (também guardadas, para não pintar de novo a cada partida).
 */
export type SurfaceSpec = {
  /** Metros cobertos por uma repetição. */
  tile: number;
  /** Cor que multiplica a textura (puxa o reboco branco para o bege do deserto, por exemplo). */
  tint: string;
  normalScale: number;
  /** Multiplica a cor acima de 1 (a madeira do set é escura demais para caixote ao sol). */
  boost?: number;
};

export const SURFACE_SPECS: Record<MapSurfaceName, SurfaceSpec> = {
  ground: { tile: 4, tint: "#f4e6cf", normalScale: 1 },
  sand: { tile: 3, tint: "#ffffff", normalScale: 0.8 },
  stone: { tile: 3.4, tint: "#f3e6d2", normalScale: 1, boost: 1.1 },
  clay: { tile: 1.3, tint: "#f2ddd0", normalScale: 1 },
  sandstone: { tile: 2.4, tint: "#ffffff", normalScale: 1 },
  plaster: { tile: 3, tint: "#f2dfc0", normalScale: 1 },
  wood: { tile: 1.2, tint: "#f0dcc4", normalScale: 1, boost: 1.9 },
  door: { tile: 1.6, tint: "#ffffff", normalScale: 1 },
};

export type SurfaceTextures = {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  /** R = oclusão, G = rugosidade. */
  orm?: THREE.Texture;
  /** Só no substituto pintado. */
  bumpMap?: THREE.Texture;
  bumpScale?: number;
  roughness: number;
};

const cache = new Map<MapSurfaceName, Promise<SurfaceTextures>>();
const painted = new Map<MapSurfaceName, MapSurface>();
const loader = new THREE.TextureLoader();

const prepare = (texture: THREE.Texture, color: boolean) => {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = 8;
  return texture;
};

/** As texturas pintadas no navegador, uma vez por sessão. */
export function paintedSurface(name: MapSurfaceName): MapSurface {
  let look = painted.get(name);
  if (!look) { look = mapSurface(name, 8); painted.set(name, look); }
  return look;
}

export function loadSurface(name: MapSurfaceName): Promise<SurfaceTextures> {
  let pending = cache.get(name);
  if (!pending) {
    const base = `/textures/fps/${name}`;
    pending = Promise.all([
      loader.loadAsync(`${base}/color.webp`), loader.loadAsync(`${base}/normal.webp`), loader.loadAsync(`${base}/orm.webp`),
    ]).then(([map, normalMap, orm]): SurfaceTextures => ({ map: prepare(map, true), normalMap: prepare(normalMap, false), orm: prepare(orm, false), roughness: 1 }))
      .catch(() => {
        const look = paintedSurface(name);
        // As pintadas cobrem `look.tile` metros por repetição; a malha usa a escala das PBR.
        const ratio = SURFACE_SPECS[name].tile / look.tile;
        for (const texture of [look.map, look.bump]) texture.repeat.set(ratio, ratio);
        return { map: look.map, bumpMap: look.bump, bumpScale: look.bumpScale, roughness: look.roughness };
      });
    cache.set(name, pending);
  }
  return pending;
}

/** Começa a baixar tudo (texturas e céu) antes da partida; pode ser chamado mais de uma vez. */
export function preloadSurfaces(names: MapSurfaceName[] = Object.keys(SURFACE_SPECS) as MapSurfaceName[]) {
  for (const name of names) void loadSurface(name);
}

/**
 * Material de uma superfície. Sai na hora só com a cor; as texturas entram quando chegam.
 * `pbr`: Standard com normal e rugosidade (Alta e Equilibrada); senão Lambert só com cor.
 * `vertexColors`: a malha traz oclusão e tom por vértice (as caixas sim, o GLB do Mirante não).
 */
export function surfaceMaterial(name: MapSurfaceName, pbr: boolean, anisotropy: number, options: { color?: THREE.ColorRepresentation; vertexColors?: boolean } = {}): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  const spec = SURFACE_SPECS[name];
  const params = { color: new THREE.Color(options.color ?? spec.tint).multiplyScalar(spec.boost ?? 1), vertexColors: options.vertexColors ?? true };
  const material = pbr
    ? new THREE.MeshStandardMaterial({ ...params, roughness: 1, metalness: 0 })
    : new THREE.MeshLambertMaterial(params);
  void loadSurface(name).then((set) => {
    for (const texture of [set.map, set.normalMap, set.orm, set.bumpMap]) if (texture) texture.anisotropy = anisotropy; // cada partida tem um renderizador novo, que reenvia a textura
    material.map = set.map;
    if (material instanceof THREE.MeshStandardMaterial) {
      material.roughness = set.roughness;
      if (set.normalMap) { material.normalMap = set.normalMap; material.normalScale.setScalar(spec.normalScale); }
      if (set.orm) { material.roughnessMap = set.orm; material.aoMap = set.orm; material.aoMapIntensity = 1; }
      if (set.bumpMap) { material.bumpMap = set.bumpMap; material.bumpScale = set.bumpScale ?? 1; }
    }
    material.needsUpdate = true;
  });
  return material;
}
