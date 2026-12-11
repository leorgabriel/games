import * as THREE from "three";
import type { FpsMap } from "../../../../../games/fps/shared/map";
import { raycastWorld } from "../../../../../games/fps/shared/raycast";
import type { FpsSurface, FpsVec3 } from "../../../../../games/fps/shared/types";
import { fadeAttribute, SlotPool, withInstanceFade } from "./pool";

/** Texturas desenhadas uma vez por página (os canvases ficam em cache entre partidas). */
const canvases = new Map<string, HTMLCanvasElement>();
function paint(key: string, draw: (ctx: CanvasRenderingContext2D, size: number) => void): HTMLCanvasElement {
  let canvas = canvases.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    draw(canvas.getContext("2d")!, 64);
    canvases.set(key, canvas);
  }
  return canvas;
}

const holeCanvas = () => paint("hole", (ctx, size) => {
  const c = size / 2;
  const ring = ctx.createRadialGradient(c, c, 0, c, c, c);
  ring.addColorStop(0, "rgba(8,6,4,1)");
  ring.addColorStop(0.18, "rgba(12,9,6,0.95)");
  ring.addColorStop(0.32, "rgba(40,30,20,0.55)");
  ring.addColorStop(0.7, "rgba(60,45,30,0.12)");
  ring.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = ring; ctx.fillRect(0, 0, size, size);
  // Lascas em volta do furo.
  ctx.strokeStyle = "rgba(20,14,8,0.5)"; ctx.lineWidth = 1.2;
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2 + Math.random() * 0.5;
    ctx.beginPath(); ctx.moveTo(c + Math.cos(angle) * 5, c + Math.sin(angle) * 5);
    ctx.lineTo(c + Math.cos(angle) * (10 + Math.random() * 10), c + Math.sin(angle) * (10 + Math.random() * 10)); ctx.stroke();
  }
});

const bloodCanvas = () => paint("blood", (ctx, size) => {
  const c = size / 2;
  ctx.fillStyle = "rgba(110,8,8,0.9)";
  ctx.beginPath(); ctx.arc(c, c, size * 0.2, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 14; i++) {
    const angle = Math.random() * Math.PI * 2, distance = size * (0.12 + Math.random() * 0.3), radius = 1.5 + Math.random() * 5;
    ctx.fillStyle = `rgba(${90 + Math.random() * 40},6,6,${0.6 + Math.random() * 0.35})`;
    ctx.beginPath(); ctx.arc(c + Math.cos(angle) * distance, c + Math.sin(angle) * distance, radius, 0, Math.PI * 2); ctx.fill();
  }
});

const Z = new THREE.Vector3(0, 0, 1);

/**
 * Uma camada de decalques: quadrados orientados pela normal da face, a 2 mm da parede, num
 * InstancedMesh (uma chamada de desenho). Com o limite cheio o mais antigo é reaproveitado;
 * todos somem devagar no fim da vida.
 */
export class DecalLayer {
  readonly mesh: THREE.InstancedMesh;
  private readonly pool: SlotPool;
  private readonly fade: THREE.InstancedBufferAttribute;
  private readonly texture: THREE.CanvasTexture;
  private readonly shown: Uint8Array;
  /** Duração do sumiço de cada vaga (encurtada quando o limite força a troca). */
  private readonly fadeSpan: Float32Array;
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly spin = new THREE.Quaternion();
  private readonly normal = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private dirty = false;

  constructor(scene: THREE.Scene, canvas: HTMLCanvasElement, readonly capacity: number, private readonly life: number, private readonly fadeMs: number) {
    this.pool = new SlotPool(capacity);
    this.shown = new Uint8Array(capacity);
    this.fadeSpan = new Float32Array(capacity);
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const geometry = new THREE.PlaneGeometry(1, 1);
    this.fade = fadeAttribute(geometry, capacity);
    const material = withInstanceFade(new THREE.MeshBasicMaterial({
      map: this.texture, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }));
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.matrix.makeScale(0, 0, 0);
    for (let index = 0; index < capacity; index++) this.mesh.setMatrixAt(index, this.matrix);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  place(now: number, point: FpsVec3, normal: FpsVec3, size: number): void {
    // Perto do limite, o mais antigo começa a sumir antes de ser reaproveitado (não some de estalo).
    if (this.pool.sweep(now) >= this.capacity - Math.max(2, this.capacity >> 3)) {
      let oldest = -1;
      for (let index = 0; index < this.capacity; index++) {
        if (this.pool.until[index] > now + 700 && (oldest < 0 || this.pool.born[index] < this.pool.born[oldest])) oldest = index;
      }
      if (oldest >= 0) { this.pool.until[oldest] = now + 700; this.fadeSpan[oldest] = 700; }
    }
    const index = this.pool.acquire(now, this.life);
    this.normal.set(normal.x, normal.y, normal.z);
    this.quaternion.setFromUnitVectors(Z, this.normal);
    this.quaternion.multiply(this.spin.setFromAxisAngle(Z, Math.random() * Math.PI * 2));
    this.position.set(point.x, point.y, point.z).addScaledVector(this.normal, 0.002);
    this.matrix.compose(this.position, this.quaternion, this.scale.setScalar(size));
    this.mesh.setMatrixAt(index, this.matrix);
    (this.fade.array as Float32Array)[index] = 1;
    this.shown[index] = 1;
    this.fadeSpan[index] = this.fadeMs;
    this.mesh.visible = true;
    this.dirty = true;
  }

  update(now: number): void {
    if (!this.mesh.visible) return;
    const fade = this.fade.array as Float32Array;
    let live = 0, changedMatrix = false;
    for (let index = 0; index < this.capacity; index++) {
      if (!this.shown[index]) continue;
      const left = this.pool.until[index] - now;
      if (left <= 0) {
        this.shown[index] = 0; fade[index] = 0;
        this.matrix.makeScale(0, 0, 0); this.mesh.setMatrixAt(index, this.matrix);
        changedMatrix = true; this.dirty = true;
        continue;
      }
      live++;
      if (left < this.fadeSpan[index]) { fade[index] = left / this.fadeSpan[index]; this.dirty = true; }
    }
    if (changedMatrix) this.mesh.instanceMatrix.needsUpdate = true;
    if (this.dirty) { this.fade.needsUpdate = true; this.mesh.instanceMatrix.needsUpdate = true; this.dirty = false; }
    if (!live) this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.texture.dispose();
    this.mesh.dispose();
  }
}

/** Furos de bala (até 64) e manchas de sangue atrás da vítima (até 24). */
export class Decals {
  readonly holes: DecalLayer;
  readonly blood: DecalLayer;
  private readonly probe = { x: 0, y: 0, z: 0 };

  constructor(scene: THREE.Scene, private readonly map: FpsMap, holeCap = 64, bloodCap = 24) {
    this.holes = new DecalLayer(scene, holeCanvas(), holeCap, 25000, 2500);
    this.blood = new DecalLayer(scene, bloodCanvas(), bloodCap, 20000, 3000);
  }

  bulletHole(now: number, point: FpsVec3, normal: FpsVec3 | null, surface: FpsSurface | "player" | null): void {
    if (!normal || surface === null || surface === "player" || surface === "clip") return;
    this.holes.place(now, point, normal, 0.09 + Math.random() * 0.03);
  }

  /** Mancha na parede (ou chão) logo atrás de quem levou o tiro, e uma gota no chão embaixo. */
  bloodSplat(now: number, point: FpsVec3, dir: FpsVec3, headshot: boolean): void {
    const behind = raycastWorld(this.map, point, dir, 2.6);
    if (behind && behind.surface !== "clip") this.blood.place(now, behind.point, behind.normal, (headshot ? 0.75 : 0.5) * (0.8 + Math.random() * 0.4));
    if (Math.random() < 0.6) {
      this.probe.x = point.x + dir.x * 0.4; this.probe.y = point.y; this.probe.z = point.z + dir.z * 0.4;
      const below = raycastWorld(this.map, this.probe, DOWN, 2.4);
      if (below && below.surface !== "clip") this.blood.place(now, below.point, below.normal, 0.35 + Math.random() * 0.25);
    }
  }

  get meshes(): THREE.InstancedMesh[] { return [this.holes.mesh, this.blood.mesh]; }
  update(now: number): void { this.holes.update(now); this.blood.update(now); }
  dispose(): void { this.holes.dispose(); this.blood.dispose(); }
}

const DOWN: FpsVec3 = { x: 0, y: -1, z: 0 };
