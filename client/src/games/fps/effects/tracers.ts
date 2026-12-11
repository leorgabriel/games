import * as THREE from "three";
import { SlotPool } from "./pool";

const TRACER_COLOR = new THREE.Color("#ffe2a0");

/**
 * Traçados de bala: todos num único LineSegments com cor por vértice e mistura aditiva.
 * Sumir é escurecer a cor (preto aditivo não aparece), então nada muda de tamanho nem aloca.
 * A ponta de trás nasce mais apagada, o que dá a cara de risco em movimento.
 */
export class Tracers {
  readonly lines: THREE.LineSegments;
  private readonly pool: SlotPool;
  private readonly positions: THREE.BufferAttribute;
  private readonly colors: THREE.BufferAttribute;
  private readonly shown: Uint8Array;

  constructor(scene: THREE.Scene, readonly capacity = 32) {
    this.pool = new SlotPool(capacity);
    this.shown = new Uint8Array(capacity);
    this.positions = new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.colors = new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.positions);
    geometry.setAttribute("color", this.colors);
    this.lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    scene.add(this.lines);
  }

  spawn(now: number, sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, life = 90): void {
    const index = this.pool.acquire(now, life);
    const p = this.positions.array as Float32Array, at = index * 6;
    p[at] = sx; p[at + 1] = sy; p[at + 2] = sz; p[at + 3] = ex; p[at + 4] = ey; p[at + 5] = ez;
    this.shown[index] = 1;
    this.positions.needsUpdate = true;
    this.lines.visible = true;
  }

  update(now: number): void {
    if (!this.lines.visible) return;
    const c = this.colors.array as Float32Array;
    let live = 0;
    for (let index = 0; index < this.capacity; index++) {
      if (!this.shown[index]) continue;
      const at = index * 6;
      if (!this.pool.alive(index, now)) {
        this.shown[index] = 0;
        c.fill(0, at, at + 6);
        continue;
      }
      live++;
      const fade = 1 - this.pool.progress(index, now);
      const tail = fade * 0.25, head = fade * 0.9;
      c[at] = TRACER_COLOR.r * tail; c[at + 1] = TRACER_COLOR.g * tail; c[at + 2] = TRACER_COLOR.b * tail;
      c[at + 3] = TRACER_COLOR.r * head; c[at + 4] = TRACER_COLOR.g * head; c[at + 5] = TRACER_COLOR.b * head;
    }
    this.colors.needsUpdate = true;
    if (!live) this.lines.visible = false;
  }

  dispose(): void {
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    (this.lines.material as THREE.Material).dispose();
  }
}
