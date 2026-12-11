import type * as THREE from "three";
import type { FpsSurface, FpsVec3 } from "../../../../../games/fps/shared/types";
import { ParticleSystem, spread } from "./particles";

/** Metal faísca; o resto levanta pó. Corpo, alcance máximo e caixas invisíveis não têm impacto. */
export const impactKind = (surface: FpsSurface | "player" | null): "spark" | "dust" | null =>
  surface === "door" ? "spark" : surface === null || surface === "player" || surface === "clip" ? null : "dust";

/**
 * Impacto de bala no cenário: faíscas aditivas no metal (portas), nuvem de pó e lascas nas
 * paredes de areia, pedra, argila, reboco, madeira e no chão.
 */
export class ImpactEffects {
  private readonly sparks: ParticleSystem;
  private readonly dust: ParticleSystem;
  private readonly chips: ParticleSystem;

  constructor(scene: THREE.Scene, scale = 1) {
    this.sparks = new ParticleSystem(scene, { capacity: Math.round(96 * scale), color: "#ffc067", gravity: 7, drag: 2, endScale: 0.2, additive: true, floor: true });
    this.dust = new ParticleSystem(scene, { capacity: Math.round(64 * scale), color: "#cdb48c", gravity: -0.25, drag: 3.2, endScale: 3.2, opacity: 0.55 });
    this.chips = new ParticleSystem(scene, { capacity: Math.round(64 * scale), color: "#6f5a3e", gravity: 9.8, drag: 0.8, endScale: 0.7, floor: true });
  }

  get meshes(): THREE.InstancedMesh[] { return [this.sparks.mesh, this.dust.mesh, this.chips.mesh]; }

  impact(now: number, point: FpsVec3, normal: FpsVec3 | null, surface: FpsSurface | "player" | null): void {
    const kind = impactKind(surface);
    if (!kind) return;
    const nx = normal?.x ?? 0, ny = normal?.y ?? 1, nz = normal?.z ?? 0;
    // Dois centímetros para fora da face: as partículas não nascem dentro da parede.
    const x = point.x + nx * 0.02, y = point.y + ny * 0.02, z = point.z + nz * 0.02;
    if (kind === "spark") {
      for (let i = 0; i < 9; i++) {
        const speed = 3 + Math.random() * 4;
        this.sparks.spawn(now, 140 + Math.random() * 180, x, y, z,
          (nx + spread() * 0.8) * speed, (ny + spread() * 0.8 + 0.3) * speed, (nz + spread() * 0.8) * speed, 0.025 + Math.random() * 0.02);
      }
      return;
    }
    for (let i = 0; i < 3; i++) {
      this.dust.spawn(now, 520 + Math.random() * 380, x, y, z,
        (nx + spread() * 0.35) * 0.9, (ny + spread() * 0.35) * 0.9 + 0.15, (nz + spread() * 0.35) * 0.9, 0.07 + Math.random() * 0.05);
    }
    for (let i = 0; i < 4; i++) {
      const speed = 1.5 + Math.random() * 2;
      this.chips.spawn(now, 300 + Math.random() * 250, x, y, z,
        (nx + spread() * 0.6) * speed, (ny + spread() * 0.6 + 0.4) * speed, (nz + spread() * 0.6) * speed, 0.018 + Math.random() * 0.014);
    }
  }

  update(now: number, dt: number): void { this.sparks.update(now, dt); this.dust.update(now, dt); this.chips.update(now, dt); }
  dispose(): void { this.sparks.dispose(); this.dust.dispose(); this.chips.dispose(); }
}
