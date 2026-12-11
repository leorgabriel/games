import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { FpsMap } from "../../../../../games/fps/shared/map";
import type { FpsQualityPreset } from "../fpsSettings";
import type { MapSurfaceName } from "../mapTextures";
import { buildBoxGeometry, buildGround, occupancyFor } from "./boxGeometry";
import { MapPost } from "./post";
import { buildProps, preloadProps } from "./props";
import { gradientSky, HAZE_COLOR, loadSky, SUN_DIRECTION } from "./sky";
import { preloadSurfaces, SURFACE_SPECS, surfaceMaterial } from "./textures";

/**
 * Montagem visual de um mapa do FPS: céu, luz do sol com sombra, chão, caixas (ou o modelo do
 * Mirante) e props. Só visual: a colisão continua nas caixas de games/fps/shared/map.ts.
 *
 * Os mapas são estáticos, então a sombra do sol é desenhada uma vez (de novo só quando chega
 * algo que projeta sombra, como os props). Quem se move (jogadores) não projeta sombra.
 */

/** Exposição do passe do mapa (o céu HDR já traz a luz certa). */
const MAP_EXPOSURE = 1;
/**
 * Exposição com que a arma em primeira pessoa (segundo passe, luzes próprias) foi ajustada.
 * O passe do mapa troca para MAP_EXPOSURE e devolve esta ao terminar.
 */
const VIEWMODEL_EXPOSURE = 1.45;

/** Por perfil: tamanho do mapa de sombra (0 = sem sombra), material PBR e pós-processamento. */
const LOOKS: Record<FpsQualityPreset["id"], { shadow: number; pbr: boolean; post: boolean; anisotropy: number }> = {
  alta: { shadow: 4096, pbr: true, post: true, anisotropy: 8 },
  equilibrada: { shadow: 2048, pbr: true, post: false, anisotropy: 4 },
  desempenho: { shadow: 1024, pbr: false, post: false, anisotropy: 2 },
};

export type FpsMapView = {
  /** Direção (unitária) de onde vem o sol, para a luz da arma bater igual. */
  sunDirection: THREE.Vector3;
  /** Uma textura do mapa, já criada (o aquecimento usa para compilar o shader de sprite). */
  warmUpTexture: THREE.Texture;
  /** Desenha a cena (com o pós do perfil Alta). Deixa a exposição pronta para o passe da arma. */
  render: (camera: THREE.Camera) => void;
  /** Chamadas de desenho e triângulos do mapa (sem avatares), contados na montagem. */
  stats: () => { meshes: number; triangles: number; instances: number };
  dispose: () => void;
};

/** Começa a baixar texturas, céu e props de um mapa antes de montar a cena. */
export function preloadFpsMap(map: FpsMap) {
  preloadSurfaces();
  void loadSky();
  preloadProps((map.props ?? []).map((prop) => prop.model));
}

export function buildFpsMap(scene: THREE.Scene, renderer: THREE.WebGLRenderer, map: FpsMap, preset: FpsQualityPreset): FpsMapView {
  const look = LOOKS[preset.id] ?? LOOKS.equilibrada;
  const extent = map.halfSize * 2;
  const owned: { dispose: () => void }[] = [];
  const root = new THREE.Group(); root.name = "fps-map"; scene.add(root);
  let disposed = false;
  preloadFpsMap(map);

  // ---------- renderizador ----------
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = look.shadow > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const refreshShadows = () => { if (!disposed) renderer.shadowMap.needsUpdate = true; };
  refreshShadows();

  // ---------- céu e neblina ----------
  const pmrem = new THREE.PMREMGenerator(renderer);
  let environment: THREE.WebGLRenderTarget | null = null;
  const useSky = (sky: THREE.DataTexture) => {
    const next = pmrem.fromEquirectangular(sky);
    environment?.dispose();
    environment = next;
    scene.environment = next.texture;
    scene.background = sky;
  };
  const fallbackSky = gradientSky();
  owned.push(fallbackSky);
  useSky(fallbackSky);
  scene.environmentIntensity = 1.35;
  scene.backgroundIntensity = 1;
  scene.fog = new THREE.Fog(HAZE_COLOR, extent * 0.55, extent * 2.6);

  // ---------- luz ----------
  const sun = new THREE.DirectionalLight("#fff0d8", 3.4);
  sun.position.copy(SUN_DIRECTION).multiplyScalar(map.halfSize * 2.5);
  sun.target.position.set(0, 0, 0);
  root.add(sun, sun.target);
  if (look.shadow) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(look.shadow, look.shadow);
    // A caixa da sombra cobre o mapa inteiro visto do sol (a diagonal do quadrado mais a altura).
    const reach = map.halfSize * 1.45;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: map.halfSize * 5.5 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 2;
  }
  // Um pouco de luz rebatida do chão quente: o ambiente do céu puro vem frio e cinza por baixo.
  const bounce = new THREE.HemisphereLight("#eef0f2", "#c9a274", 0.9);
  root.add(bounce);

  // ---------- materiais ----------
  const materials = new Map<string, THREE.Material>();
  const materialFor: MaterialFor = (name, options = {}) => {
    const key = `${name}|${options.vertexColors ?? true}|${options.color === undefined ? "" : new THREE.Color(options.color).getHexString()}`;
    let material = materials.get(key);
    if (!material) {
      material = surfaceMaterial(name, look.pbr, Math.min(look.anisotropy, renderer.capabilities.getMaxAnisotropy()), options);
      materials.set(key, material);
      owned.push(material);
    }
    return material;
  };
  const addMesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = root) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = look.shadow > 0;
    parent.add(mesh);
    owned.push(geometry);
    return mesh;
  };

  // ---------- chão e caixas ----------
  const occupancy = map.model ? null : occupancyFor(map.boxes);
  const ground = addMesh(buildGround(map.halfSize, SURFACE_SPECS.ground.tile, occupancy), materialFor("ground"));
  ground.castShadow = false;
  if (map.model) ground.position.y = -0.025; // o Mirante tem piso próprio; o chão só tapa o vão

  if (!map.model) {
    const geometries = buildBoxGeometry(map.boxes, { tile: (surface) => SURFACE_SPECS[surface].tile, halfSize: map.halfSize });
    for (const [surface, geometry] of geometries) addMesh(geometry, materialFor(surface));
  } else {
    loadMirante(map, look.pbr, materialFor, (object) => {
      if (disposed) { disposeTree(object); return; }
      object.traverse((child) => { if (child instanceof THREE.Mesh) { child.castShadow = child.receiveShadow = look.shadow > 0; owned.push(child.geometry, child.material as THREE.Material); } });
      root.add(object);
      refreshShadows();
    });
  }

  // ---------- props ----------
  const props = buildProps(map.props ?? [], !look.pbr, look.shadow > 0);
  root.add(props.group);
  owned.push(props);

  // Quando o céu e os props chegam: ambiente novo, sombra refeita e shaders compilados antes do tiroteio.
  void Promise.all([
    loadSky().then((sky) => { if (sky && !disposed) useSky(sky); }),
    props.ready,
  ]).then(() => {
    if (disposed) return;
    refreshShadows();
    return renderer.compileAsync(scene, new THREE.PerspectiveCamera());
  }).catch(() => { /* compilar antes é só uma gentileza */ });

  // ---------- pós (Alta) ----------
  let post: MapPost | null = null;
  let postCamera: THREE.Camera | null = null;

  return {
    sunDirection: SUN_DIRECTION.clone(),
    warmUpTexture: fallbackSky,
    render(camera) {
      renderer.toneMappingExposure = MAP_EXPOSURE;
      if (look.post) {
        if (postCamera !== camera) { post?.dispose(); post = new MapPost(renderer, scene, camera); postCamera = camera; }
        post!.render();
      } else renderer.render(scene, camera);
      renderer.toneMappingExposure = VIEWMODEL_EXPOSURE;
    },
    stats() {
      let meshes = 0, triangles = 0, instances = 0;
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = object.geometry as THREE.BufferGeometry;
        const count = (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;
        const copies = object instanceof THREE.InstancedMesh ? object.count : 1;
        meshes++; triangles += count * copies; instances += copies;
      });
      return { meshes, triangles, instances };
    },
    dispose() {
      disposed = true;
      post?.dispose();
      root.removeFromParent();
      for (const item of owned) item.dispose();
      environment?.dispose();
      pmrem.dispose();
      if (scene.environment === environment?.texture) scene.environment = null;
      scene.background = null;
      scene.environment = null;
    },
  };
}

function disposeTree(object: THREE.Object3D) {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) { child.geometry.dispose(); (child.material as THREE.Material).dispose(); }
  });
}

/** Superfície de cada nó do GLB do Mirante (nome do nó); "accent*" são blocos pintados. */
const MIRANTE_LOOKS: Record<string, MapSurfaceName | undefined> = { floor: "sand", wall: "plaster", prop: "wood", wood: "wood", trunk: "wood" };
/** Para onde a cor dos blocos pintados é puxada: 60% (antes 75%, que apagava os acentos). */
const MIRANTE_BEIGE = new THREE.Color("#b9ab92");

type MaterialFor = (name: MapSurfaceName, options?: { color?: THREE.ColorRepresentation; vertexColors?: boolean }) => THREE.Material;

/**
 * O GLB do Mirante: uma malha por tipo de superfície. O modelo é encolhido na horizontal
 * (modelScale) para acompanhar a colisão; por isso o UV é refeito aqui a partir da posição já
 * encolhida (projeção pelo eixo dominante da normal, em metros), em vez de usar o UV do arquivo,
 * que ficava espremido em 75% na horizontal.
 */
function loadMirante(map: FpsMap, pbr: boolean, materialFor: MaterialFor, done: (object: THREE.Object3D) => void) {
  const scale = map.modelScale ?? 1;
  new GLTFLoader().loadAsync(map.model!).then((gltf) => {
    gltf.scene.scale.set(scale, 1, scale);
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const source = object.material as THREE.MeshStandardMaterial;
      const accent = object.name.startsWith("accent");
      const surface = MIRANTE_LOOKS[object.name] ?? (accent ? "sandstone" : undefined);
      if (surface) {
        const tile = object.name === "trunk" ? 0.8 : SURFACE_SPECS[surface].tile;
        worldUv(object.geometry as THREE.BufferGeometry, object.matrixWorld, tile);
        const color = accent ? source.color.clone().lerp(MIRANTE_BEIGE, 0.6) : object.name === "trunk" ? new THREE.Color("#8a6a52") : undefined;
        object.material = materialFor(surface, { vertexColors: false, ...(color ? { color } : {}) });
      } else {
        // Folhagem, postes e afins: cor do arquivo.
        object.material = pbr
          ? new THREE.MeshStandardMaterial({ color: source.color, roughness: 0.9, side: source.side })
          : new THREE.MeshLambertMaterial({ color: source.color, side: source.side });
      }
      source.dispose();
    });
    done(gltf.scene);
  }).catch(() => { /* sem o visual, a partida segue: a colisão está no servidor */ });
}

/**
 * UV em metros a partir da posição no mundo (já com a escala do modelo), projetado no plano do
 * eixo dominante da normal: topo usa (x, z), paredes usam (horizontal, altura).
 */
function worldUv(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, tile: number) {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  if (!normal) return;
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(matrix);
    n.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    const [u, v] = ay >= ax && ay >= az ? [p.x, p.z] : ax >= az ? [p.z, p.y] : [p.x, p.y];
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}
