import { useEffect, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { fpsMap, type FpsBox, type FpsMapId, type FpsTeam } from "../../../../games/fps/shared/map";
import type { FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { instantiateCharacter, loadCharacter } from "./characterModel";
import { buildAvatarWeapon } from "./weaponModels";

/**
 * Imagens do lobby (prévia do mapa, armas e soldados), renderizadas no navegador a partir
 * dos mesmos modelos do jogo, com fundo transparente. Um renderizador só, criado na primeira
 * imagem; cada imagem vira um data URL guardado em memória.
 */
let renderer: THREE.WebGLRenderer | null = null;
let environment: THREE.Texture | null = null;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, Promise<string>>();

function getRenderer(): THREE.WebGLRenderer {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.3;
    const pmrem = new THREE.PMREMGenerator(renderer);
    environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
    pmrem.dispose();
  }
  return renderer;
}

type Shot = { width: number; height: number; camera: (box: THREE.Box3, aspect: number) => THREE.Camera; exposure?: number };

/** Renderiza o objeto com materiais copiados (os modelos são compartilhados com a partida). */
function render(object: THREE.Object3D, shot: Shot): string {
  const gl = getRenderer();
  gl.setSize(shot.width, shot.height, false);
  gl.toneMappingExposure = shot.exposure ?? 1.3;
  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.add(new THREE.HemisphereLight("#f3f6ff", "#8a6a48", 1.8));
  const sun = new THREE.DirectionalLight("#fff0d6", 2.4); sun.position.set(4, 8, 6); scene.add(sun);
  const copies: THREE.Material[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.material = (Array.isArray(child.material) ? child.material : [child.material]).map((material: THREE.Material) => {
      const copy = material.clone();
      if (copy instanceof THREE.MeshStandardMaterial) { copy.envMap = null; copy.transparent = false; copy.opacity = 1; }
      copies.push(copy); return copy;
    });
    if ((child.material as THREE.Material[]).length === 1) child.material = (child.material as THREE.Material[])[0];
  });
  scene.add(object);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  gl.clear();
  gl.render(scene, shot.camera(box, shot.width / shot.height));
  const url = gl.domElement.toDataURL("image/png");
  scene.remove(object);
  for (const copy of copies) copy.dispose();
  return url;
}

/** Uma imagem por chave; as renderizações entram numa fila para não disputar o contexto. */
function thumbnail(key: string, build: () => Promise<THREE.Object3D>, shot: Shot, cleanup?: (object: THREE.Object3D) => void): Promise<string> {
  let pending = cache.get(key);
  if (!pending) {
    pending = queue.then(build).then((object) => { try { return render(object, shot); } finally { cleanup?.(object); } });
    queue = pending.catch(() => undefined);
    pending.catch(() => cache.delete(key));
    cache.set(key, pending);
  }
  return pending;
}

/** Câmera em perspectiva que enquadra a caixa vista de `direction`. */
const framed = (direction: THREE.Vector3, fov = 30, margin = 1.08) => (box: THREE.Box3, aspect: number): THREE.Camera => {
  const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const radius = size.length() / 2;
  const vertical = THREE.MathUtils.degToRad(fov) / 2, horizontal = Math.atan(Math.tan(vertical) * aspect);
  const distance = radius * margin / Math.sin(Math.min(vertical, horizontal));
  const camera = new THREE.PerspectiveCamera(fov, aspect, distance / 100, distance * 4);
  camera.position.copy(center).addScaledVector(direction.clone().normalize(), distance);
  camera.lookAt(center);
  return camera;
};

/** Corpo inteiro de frente, ocupando a altura da imagem. */
const fullBody = (box: THREE.Box3, aspect: number): THREE.Camera => {
  const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const fov = 24, half = Math.max(size.y / 2, size.x / 2 / aspect) * 1.06;
  const distance = half / Math.tan(THREE.MathUtils.degToRad(fov) / 2) + size.z / 2;
  const camera = new THREE.PerspectiveCamera(fov, aspect, .05, distance * 3);
  camera.position.set(center.x, center.y + size.y * .04, center.z + distance);
  camera.lookAt(center);
  return camera;
};

/** Câmera ortográfica justa (armas de perfil). */
const profile = (margin = 1.06) => (box: THREE.Box3, aspect: number): THREE.Camera => {
  const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  // De lado (+X): a largura da imagem é o comprimento em Z, a altura é Y.
  let halfW = size.z / 2 * margin, halfH = size.y / 2 * margin;
  if (halfW / halfH > aspect) halfH = halfW / aspect; else halfW = halfH * aspect;
  const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, .01, size.x * 4 + 10);
  camera.position.set(center.x + size.x * 2 + 2, center.y, center.z);
  camera.lookAt(center);
  return camera;
};

const BOX_COLORS: Record<Exclude<FpsBox["material"], "clip">, string> = {
  sand: "#c8ab7f", stone: "#9b8f7f", clay: "#b5835f", wood: "#8a6548", sandstone: "#c7a674", plaster: "#dbc7a4", door: "#3f7a76",
};

const MODEL_COLORS: Record<string, string> = { floor: "#d6bd92", wall: "#cfb48c", prop: "#9c7553", wood: "#8a6548", trunk: "#6b4f3a" };

async function buildMap(id: FpsMapId): Promise<THREE.Object3D> {
  const map = fpsMap(id);
  const group = new THREE.Group();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.halfSize * 2, map.halfSize * 2), new THREE.MeshStandardMaterial({ color: "#a9875f", roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  // O mapa com modelo já tem piso; o chão quadrado só serve aos mapas de caixas.
  if (!map.model) group.add(ground); else ground.geometry.dispose();
  if (map.model) {
    const gltf = await new GLTFLoader().loadAsync(map.model);
    // Mesmas cores da partida (lá vêm com textura); os detalhes pintados ficam mais sóbrios.
    gltf.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const color = MODEL_COLORS[child.name];
      const material = child.material as THREE.MeshStandardMaterial;
      if (color) material.color.set(color); else if (child.name.startsWith("accent")) material.color.lerp(new THREE.Color("#8d8577"), .45);
    });
    gltf.scene.scale.set(map.modelScale ?? 1, 1, map.modelScale ?? 1);
    group.add(gltf.scene);
  } else {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const materials = new Map<string, THREE.Material>();
    for (const box of map.boxes) {
      if (box.material === "clip") continue;
      let material = materials.get(box.material);
      if (!material) { material = new THREE.MeshStandardMaterial({ color: BOX_COLORS[box.material], roughness: .95 }); materials.set(box.material, material); }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(box.width, box.height, box.depth); mesh.position.set(box.x, box.y + box.height / 2, box.z);
      group.add(mesh);
    }
  }
  return group;
}

const disposeAll = (object: THREE.Object3D) => object.traverse((child) => {
  if (child instanceof THREE.Mesh && !child.userData.sharedAsset) child.geometry.dispose();
});

export const mapThumbnail = (id: FpsMapId) => thumbnail(`map:${id}`, () => buildMap(id),
  { width: 720, height: 430, camera: framed(new THREE.Vector3(.35, 1.45, 1), 32, .72), exposure: .75 }, disposeAll);

export const characterThumbnail = (team: FpsTeam) => thumbnail(`character:${team}`, async () => {
  const asset = await loadCharacter(team);
  const group = new THREE.Group();
  const body = instantiateCharacter(asset, team).root;
  // De frente, levemente de lado: CT olha para a direita da imagem, TR para a esquerda.
  body.rotation.y = Math.PI + (team === "ct" ? -.45 : .45);
  group.add(body);
  return group;
}, { width: 300, height: 520, camera: fullBody });

export const weaponThumbnail = (id: FpsWeaponId) => thumbnail(`weapon:${id}`, () => new Promise<THREE.Object3D>((resolve, reject) => {
  // O modelo chega depois (GLB); a faca é montada na hora. Sem modelo em 30 s, desiste
  // (a imagem é refeita na próxima vez que o lobby pedir).
  let group: THREE.Group | undefined;
  let loaded = id === "knife";
  const timer = window.setTimeout(() => reject(new Error(`modelo de ${id} não carregou`)), 30000);
  const ready = () => { loaded = true; if (group) { window.clearTimeout(timer); resolve(group); } };
  group = buildAvatarWeapon(id, ready);
  if (loaded) ready();
}), { width: 360, height: 140, camera: profile() });

/** Data URL da imagem (ou null enquanto renderiza ou se o WebGL faltar). */
export function useThumbnail(make: () => Promise<string>, key: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    make().then((value) => { if (active) setUrl(value); }).catch(() => { /* sem imagem */ });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return url;
}
