import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { FpsProp } from "../../../../../games/fps/shared/map";

/**
 * Props só visuais dos mapas (sem colisão): um InstancedMesh por peça de cada modelo, então
 * dez barris custam uma chamada de desenho. Os GLBs são modelos CC0 do Poly Haven comprimidos
 * com meshopt (scripts/games/fps/assets/build-map-props.mjs); "awning" (toldo) e "pipe" (cano)
 * são montados aqui mesmo.
 */
const MODEL_FILES: Record<string, string> = {
  barrel: "barrel", barrelRed: "barrelRed", crate: "crate", sack: "sack", pot: "pot", jerrycan: "jerrycan",
  utilityBox: "utilityBox", plant: "plant", plasticCrate: "plasticCrate", trashbag: "trashbag",
};

type Part = { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial };
const cache = new Map<string, Promise<Part[] | null>>();
let loader: GLTFLoader | null = null;

/** Peças do modelo com a transformação do arquivo já aplicada na geometria (uma vez por sessão). */
function loadModel(model: string): Promise<Part[] | null> {
  let pending = cache.get(model);
  if (!pending) {
    loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    pending = loader.loadAsync(`/models/fps/props/${MODEL_FILES[model]}.glb`).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const parts: Part[] = [];
      gltf.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = (object.geometry as THREE.BufferGeometry).clone().applyMatrix4(object.matrixWorld);
        geometry.computeBoundingSphere();
        parts.push({ geometry, material: object.material as THREE.MeshStandardMaterial });
      });
      return parts;
    }).catch(() => null);
    cache.set(model, pending);
  }
  return pending;
}

export function preloadProps(models: Iterable<string>) {
  for (const model of models) if (MODEL_FILES[model]) void loadModel(model);
}

/** Lona listrada (branco e cinza): a cor de cada toldo vem do instanceColor. */
let stripes: THREE.CanvasTexture | null = null;
function stripeTexture(): THREE.CanvasTexture {
  if (stripes) return stripes;
  const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 4;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? "#f1ece2" : "#bdb6aa"; ctx.fillRect(i * 8, 0, 8, 4); }
  stripes = new THREE.CanvasTexture(canvas);
  stripes.colorSpace = THREE.SRGBColorSpace;
  stripes.wrapS = THREE.RepeatWrapping;
  return stripes;
}

/** Toldo: lona inclinada (borda de trás 0,4 m acima da frente, encostada na parede) e sanefa. */
function awningGeometry(): THREE.BufferGeometry {
  const width = 2.4, depth = 1, rise = 0.4, valance = 0.18;
  const slope = new THREE.PlaneGeometry(width, Math.hypot(depth, rise));
  slope.rotateX(-Math.PI / 2 + Math.atan2(rise, depth)); slope.translate(0, rise / 2, 0);
  const front = new THREE.PlaneGeometry(width, valance); front.translate(0, -valance / 2, depth / 2);
  const merged = mergeGeometries([slope, front]);
  // Listras correndo da parede para fora: o U da lona cobre 3 listras por metro.
  const uv = merged.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * width * 0.75);
  return merged;
}

function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (const part of parts) {
    const base = positions.length / 3;
    positions.push(...(part.getAttribute("position").array as Float32Array));
    normals.push(...(part.getAttribute("normal").array as Float32Array));
    uvs.push(...(part.getAttribute("uv").array as Float32Array));
    for (const index of part.getIndex()!.array as Uint16Array) indices.push(base + index);
    part.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Cores dos toldos, sorteadas pela posição (sempre a mesma em cada lugar). */
const AWNING_COLORS = ["#b5452f", "#2f7a74", "#c48a2c", "#5b6e3a", "#8a3f5c"];

export type PropLayer = {
  group: THREE.Group;
  /** Resolve quando todos os modelos chegaram (ou falharam): hora de refazer as sombras. */
  ready: Promise<void>;
  dispose: () => void;
};

const matrixFor = (prop: FpsProp, target: THREE.Matrix4, heightScale = false) => {
  const scale = prop.scale ?? 1;
  return target.compose(
    new THREE.Vector3(prop.x, prop.y, prop.z),
    new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, prop.rot ?? 0),
    heightScale ? new THREE.Vector3(1, scale, 1) : new THREE.Vector3(scale, scale, scale),
  );
};

/**
 * Monta os props de um mapa. `lambert`: perfil Desempenho, troca o material do arquivo por um
 * Lambert só com a cor. O grupo entra na cena logo; as instâncias aparecem quando cada GLB chega.
 */
export function buildProps(props: FpsProp[], lambert: boolean, shadows: boolean): PropLayer {
  const group = new THREE.Group();
  group.name = "fps-map-props";
  const owned: { dispose: () => void }[] = [];
  let disposed = false;
  const byModel = new Map<string, FpsProp[]>();
  for (const prop of props) {
    const list = byModel.get(prop.model);
    if (list) list.push(prop); else byModel.set(prop.model, [prop]);
  }
  const matrix = new THREE.Matrix4();
  const addInstanced = (geometry: THREE.BufferGeometry, material: THREE.Material, items: FpsProp[], heightScale = false, colors?: string[]) => {
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    items.forEach((item, index) => {
      mesh.setMatrixAt(index, matrixFor(item, matrix, heightScale));
      if (colors) mesh.setColorAt(index, new THREE.Color(colors[Math.abs(Math.round(item.x * 7 + item.z * 13)) % colors.length]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = shadows; mesh.receiveShadow = shadows;
    group.add(mesh);
    owned.push(mesh);
    return mesh;
  };
  const toLambert = (source: THREE.MeshStandardMaterial) => new THREE.MeshLambertMaterial({ map: source.map, color: source.color });

  const awnings = byModel.get("awning");
  if (awnings) {
    const geometry = awningGeometry();
    const material = lambert
      ? new THREE.MeshLambertMaterial({ map: stripeTexture(), side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.95, side: THREE.DoubleSide });
    owned.push(geometry, material);
    addInstanced(geometry, material, awnings, false, AWNING_COLORS);
  }
  const pipes = byModel.get("pipe");
  if (pipes) {
    // Cano de 1 m (a escala vertical dá a altura), com o pé virado para fora na base.
    const geometry = new THREE.CylinderGeometry(0.05, 0.05, 1, 8, 1, true).translate(0, 0.5, 0);
    const material = lambert
      ? new THREE.MeshLambertMaterial({ color: "#6f6a62" })
      : new THREE.MeshStandardMaterial({ color: "#77716a", roughness: 0.55, metalness: 0.6 });
    owned.push(geometry, material);
    addInstanced(geometry, material, pipes, true);
  }

  const loads = [...byModel].filter(([model]) => MODEL_FILES[model]).map(([model, items]) => loadModel(model).then((parts) => {
    if (disposed || !parts) return;
    for (const part of parts) {
      const material = lambert ? toLambert(part.material) : part.material;
      if (lambert) owned.push(material);
      addInstanced(part.geometry, material, items);
    }
  }));
  return {
    group,
    ready: Promise.all(loads).then(() => undefined),
    dispose: () => {
      disposed = true;
      group.removeFromParent();
      // As geometrias e materiais dos GLBs ficam no cache (só o envio à GPU é liberado aqui).
      for (const item of owned) item.dispose();
      for (const parts of cache.values()) void parts.then((list) => list?.forEach((part) => {
        part.geometry.dispose(); part.material.dispose();
        for (const texture of [part.material.map, part.material.normalMap, part.material.roughnessMap, part.material.metalnessMap, part.material.aoMap]) texture?.dispose();
      }));
    },
  };
}
