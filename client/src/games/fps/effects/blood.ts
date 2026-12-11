import type * as THREE from "three";
import type { FpsVec3 } from "../../../../../games/fps/shared/types";
import { ParticleSystem, spread } from "./particles";

/**
 * Jato de sangue no ponto de entrada, saindo na direção do projétil (atravessa e sai pelas
 * costas), com gravidade e vida curta. Tiro na cabeça espirra mais.
 */
export class BloodBursts {
  private readonly particles: ParticleSystem;

  constructor(scene: THREE.Scene, capacity = 200) {
    this.particles = new ParticleSystem(scene, { capacity, color: "#7a0d0d", gravity: 9.8, drag: 1.6, endScale: 0.55, floor: true, opacity: 0.95 });
  }

  get mesh(): THREE.InstancedMesh { return this.particles.mesh; }

  burst(now: number, point: FpsVec3, dir: FpsVec3, headshot: boolean, scale = 1): void {
    const count = Math.round((headshot ? 22 : 11) * scale);
    const power = headshot ? 4.2 : 3;
    for (let i = 0; i < count; i++) {
      const speed = power * (0.35 + Math.random() * 0.65);
      // Parte do jato volta para quem atirou (respingo de entrada), o resto atravessa.
      const back = Math.random() < 0.25 ? -0.45 : 1;
      this.particles.spawn(now, 320 + Math.random() * 320,
        point.x, point.y, point.z,
        dir.x * speed * back + spread() * 1.1, dir.y * speed * back + Math.random() * 1.4, dir.z * speed * back + spread() * 1.1,
        (headshot ? 0.055 : 0.045) * (0.6 + Math.random() * 0.8));
    }
  }

  update(now: number, dt: number): void { this.particles.update(now, dt); }
  dispose(): void { this.particles.dispose(); }
}
