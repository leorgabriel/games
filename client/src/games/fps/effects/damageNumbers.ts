import * as THREE from "three";
import type { FpsVec3 } from "../../../../../games/fps/shared/types";
import { SlotPool } from "./pool";

const LIFE = 800;

/**
 * Números de dano flutuando no ponto do acerto, projetados na tela. Elementos DOM fixos
 * (um por vaga), reposicionados por transform só enquanto vivos. Os chumbos de um mesmo
 * disparo de escopeta no mesmo alvo somam num número só.
 */
export class DamageNumbers {
  private readonly pool: SlotPool;
  private readonly items: HTMLSpanElement[] = [];
  private readonly world: Float32Array;
  private readonly amount: Int32Array;
  private readonly shotId: Float64Array;
  private readonly victim: string[];
  private readonly drift: Float32Array;
  private readonly shown: Uint8Array;
  private readonly root: HTMLDivElement;
  private readonly point = new THREE.Vector3();

  constructor(host: HTMLElement, readonly capacity = 12) {
    this.pool = new SlotPool(capacity);
    this.world = new Float32Array(capacity * 3);
    this.amount = new Int32Array(capacity);
    this.shotId = new Float64Array(capacity);
    this.drift = new Float32Array(capacity);
    this.shown = new Uint8Array(capacity);
    this.victim = new Array<string>(capacity).fill("");
    this.root = document.createElement("div");
    this.root.className = "fps-damage-numbers";
    this.root.setAttribute("aria-hidden", "true");
    for (let index = 0; index < capacity; index++) {
      const item = document.createElement("span");
      item.style.display = "none";
      this.root.appendChild(item); this.items.push(item);
    }
    host.appendChild(this.root);
  }

  spawn(now: number, at: FpsVec3, damage: number, headshot: boolean, killed: boolean, shotId: number, victim: string): void {
    for (let index = 0; index < this.capacity; index++) {
      if (this.shown[index] && this.shotId[index] === shotId && this.victim[index] === victim && this.pool.alive(index, now)) {
        this.amount[index] += damage;
        this.items[index].textContent = String(this.amount[index]);
        if (headshot) this.items[index].classList.add("head");
        if (killed) this.items[index].classList.add("kill");
        return;
      }
    }
    const index = this.pool.acquire(now, LIFE);
    this.world[index * 3] = at.x; this.world[index * 3 + 1] = at.y; this.world[index * 3 + 2] = at.z;
    this.amount[index] = damage; this.shotId[index] = shotId; this.victim[index] = victim;
    this.drift[index] = (Math.random() - 0.5) * 40;
    this.shown[index] = 1;
    const item = this.items[index];
    item.textContent = String(damage);
    item.className = `${headshot ? "head" : ""}${killed ? " kill" : ""}`;
    item.style.display = "block";
  }

  update(now: number, camera: THREE.Camera, width: number, height: number): void {
    for (let index = 0; index < this.capacity; index++) {
      if (!this.shown[index]) continue;
      const item = this.items[index];
      if (!this.pool.alive(index, now)) { this.shown[index] = 0; item.style.display = "none"; continue; }
      const t = this.pool.progress(index, now);
      this.point.set(this.world[index * 3], this.world[index * 3 + 1], this.world[index * 3 + 2]).project(camera);
      if (this.point.z > 1 || this.point.z < -1) { item.style.opacity = "0"; continue; }
      const x = (this.point.x * 0.5 + 0.5) * width + this.drift[index] * t;
      const y = (-this.point.y * 0.5 + 0.5) * height - 46 * t;
      item.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%) scale(${(t < 0.12 ? 0.7 + t * 4 : 1.18 - t * 0.18).toFixed(3)})`;
      item.style.opacity = (t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4).toFixed(3);
    }
  }

  dispose(): void { this.root.remove(); }
}
