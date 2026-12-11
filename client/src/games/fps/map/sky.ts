import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";

/**
 * Céu: "Qwantani Afternoon (Pure Sky)" do Poly Haven (CC0), 1k em HDR. Vira o fundo e, filtrado
 * pelo PMREM, a luz ambiente dos materiais (scene.environment).
 *
 * O sol do arquivo passa de 100 000 de radiância: deixado assim, ele viraria uma segunda luz
 * direcional dentro do ambiente, somada à DirectionalLight que faz as sombras. Por isso o HDR é
 * cortado em SUN_CLAMP antes de tudo, e a direção do sol (medida no arquivo) vira a da luz.
 */
const SKY_URL = "/textures/fps/sky.hdr";
const SUN_CLAMP = 14;

/** Pixel mais claro do HDR (614, 139 em 1024x512): 41° de altura. Em coordenadas do three. */
export const SUN_DIRECTION = new THREE.Vector3(0.611, 0.655, 0.444).normalize();
/** Neblina da cor do horizonte do HDR, um pouco mais quente para casar com a areia. */
export const HAZE_COLOR = new THREE.Color("#cdc6ba");

let skyPromise: Promise<THREE.DataTexture | null> | null = null;

/** O HDR já cortado e em meia precisão (filtrável em qualquer WebGL2); um por sessão. */
export function loadSky(): Promise<THREE.DataTexture | null> {
  skyPromise ??= new HDRLoader().setDataType(THREE.FloatType).loadAsync(SKY_URL).then((source) => {
    const { width, height, data } = source.image as { width: number; height: number; data: Float32Array };
    const half = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i], SUN_CLAMP));
    source.dispose();
    const texture = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.flipY = true;
    texture.needsUpdate = true;
    return texture;
  }).catch(() => null);
  return skyPromise;
}

/**
 * Céu de reserva enquanto o HDR não chega (ou se faltar): degradê do azul do zênite ao bege
 * do horizonte, com um sol suave na mesma direção da luz.
 */
export function gradientSky(): THREE.DataTexture {
  const width = 64, height = 32;
  const data = new Uint16Array(width * height * 4);
  const zenith = new THREE.Color(0.07, 0.12, 0.24), horizon = new THREE.Color(0.5, 0.5, 0.5), ground = new THREE.Color(0.28, 0.24, 0.2);
  const color = new THREE.Color(), direction = new THREE.Vector3();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // Como no HDR, a linha 0 é o alto do céu (flipY a leva para v = 1, que é +y).
    const v = 1 - (y + 0.5) / height, u = (x + 0.5) / width;
    const elevation = (v - 0.5) * Math.PI, azimuth = (u - 0.5) * Math.PI * 2;
    direction.set(Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.sin(azimuth));
    if (direction.y >= 0) color.copy(horizon).lerp(zenith, Math.pow(direction.y, 0.6));
    else color.copy(horizon).lerp(ground, Math.min(1, -direction.y * 4));
    const sun = Math.pow(Math.max(0, direction.dot(SUN_DIRECTION)), 64) * 6;
    const i = (y * width + x) * 4;
    data[i] = THREE.DataUtils.toHalfFloat(color.r + sun);
    data[i + 1] = THREE.DataUtils.toHalfFloat(color.g + sun * 0.95);
    data[i + 2] = THREE.DataUtils.toHalfFloat(color.b + sun * 0.85);
    data[i + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}
