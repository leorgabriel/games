import * as THREE from "three";
import { fadeAttribute, SlotPool, withInstanceFade } from "./pool";

export type ParticleOptions = {
  capacity: number;
  color: THREE.ColorRepresentation;
  /** m/s² para baixo (negativo sobe, como poeira quente). */
  gravity: number;
  /** Fração da velocidade perdida por segundo. */
  drag: number;
  /** Tamanho no fim da vida em relação ao início (poeira cresce, faísca encolhe). */
  endScale: number;
  additive?: boolean;
  /** Para no chão (y = 0) em vez de atravessar. */
  floor?: boolean;
  opacity?: number;
};

/**
 * Partículas num único InstancedMesh: posição, velocidade e tamanho em arrays fixos, matriz
 * por instância reescrita só para as vivas. Instância morta vira escala zero uma vez e não é
 * mais tocada. Sem alocação por quadro.
 */
export class ParticleSystem {
  readonly mesh: THREE.InstancedMesh;
  private readonly pool: SlotPool;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  private readonly size: Float32Array;
  private readonly fade: THREE.InstancedBufferAttribute;
  private readonly shown: Uint8Array;
  private readonly matrix = new THREE.Matrix4();
  private active = 0;

  constructor(scene: THREE.Scene, private readonly options: ParticleOptions) {
    const { capacity } = options;
    this.pool = new SlotPool(capacity);
    this.position = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.shown = new Uint8Array(capacity);
    const geometry = new THREE.IcosahedronGeometry(0.5, 0);
    this.fade = fadeAttribute(geometry, capacity);
    const material = withInstanceFade(new THREE.MeshBasicMaterial({
      color: options.color, transparent: true, depthWrite: false, opacity: options.opacity ?? 1,
      blending: options.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // a esfera de contorno é a da geometria na origem
    this.matrix.makeScale(0, 0, 0);
    for (let index = 0; index < capacity; index++) this.mesh.setMatrixAt(index, this.matrix);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  spawn(now: number, life: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const index = this.pool.acquire(now, life);
    const at = index * 3;
    this.position[at] = x; this.position[at + 1] = y; this.position[at + 2] = z;
    this.velocity[at] = vx; this.velocity[at + 1] = vy; this.velocity[at + 2] = vz;
    this.size[index] = size;
    this.shown[index] = 1;
    this.active++;
    this.mesh.visible = true;
  }

  update(now: number, dt: number): void {
    if (!this.active) return;
    const { gravity, drag, endScale, floor } = this.options;
    const keep = Math.max(0, 1 - drag * dt);
    let live = 0;
    const fade = this.fade.array as Float32Array;
    for (let index = 0; index < this.pool.capacity; index++) {
      if (!this.shown[index]) continue;
      if (!this.pool.alive(index, now)) {
        this.shown[index] = 0;
        this.matrix.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(index, this.matrix);
        fade[index] = 0;
        continue;
      }
      live++;
      const at = index * 3;
      this.velocity[at + 1] -= gravity * dt;
      this.velocity[at] *= keep; this.velocity[at + 1] *= keep; this.velocity[at + 2] *= keep;
      this.position[at] += this.velocity[at] * dt;
      this.position[at + 1] += this.velocity[at + 1] * dt;
      this.position[at + 2] += this.velocity[at + 2] * dt;
      if (floor && this.position[at + 1] < 0.01) {
        this.position[at + 1] = 0.01;
        this.velocity[at] = this.velocity[at + 1] = this.velocity[at + 2] = 0;
      }
      const t = this.pool.progress(index, now);
      const scale = this.size[index] * (1 + (endScale - 1) * t);
      this.matrix.makeScale(scale, scale, scale);
      this.matrix.setPosition(this.position[at], this.position[at + 1], this.position[at + 2]);
      this.mesh.setMatrixAt(index, this.matrix);
      fade[index] = 1 - t * t;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.fade.needsUpdate = true;
    this.active = live;
    if (!live) this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** Aleatório simétrico em [-1, 1]. */
export const spread = () => Math.random() * 2 - 1;
