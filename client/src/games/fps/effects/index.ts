import type * as THREE from "three";
import type { FpsMap } from "../../../../../games/fps/shared/map";
import type { FpsHitEvent, FpsImpact, FpsVec3 } from "../../../../../games/fps/shared/types";
import { BloodBursts } from "./blood";
import { Decals } from "./decals";
import { ImpactEffects } from "./impacts";
import { Tracers } from "./tracers";

export type EffectsQuality = "alta" | "equilibrada" | "desempenho";

/**
 * Efeitos 3D de combate da cena, todos em pools fixos criados uma vez: traçados, sangue,
 * impactos e decalques. A cena só chama os métodos por evento e `update` por quadro.
 */
export class CombatEffects {
  readonly tracers: Tracers;
  readonly blood: BloodBursts;
  readonly impacts: ImpactEffects;
  readonly decals: Decals;
  private readonly amount: number;

  constructor(scene: THREE.Scene, map: FpsMap, quality: EffectsQuality) {
    // No perfil "desempenho" os pools encolhem; nos outros, o custo é o mesmo (poucas chamadas).
    this.amount = quality === "desempenho" ? 0.5 : 1;
    this.tracers = new Tracers(scene, 32);
    this.blood = new BloodBursts(scene, Math.round(200 * this.amount));
    this.impacts = new ImpactEffects(scene, this.amount);
    this.decals = new Decals(scene, map, quality === "desempenho" ? 32 : 64, quality === "desempenho" ? 12 : 24);
  }

  /** Tudo que precisa de shader compilado no aquecimento. */
  get objects(): THREE.Object3D[] { return [this.tracers.lines, this.blood.mesh, ...this.impacts.meshes, ...this.decals.meshes]; }

  tracer(now: number, from: FpsVec3, to: FpsVec3, life?: number): void {
    this.tracers.spawn(now, from.x, from.y, from.z, to.x, to.y, to.z, life);
  }

  /** Onde a bala parou no cenário: pó/faíscas e o furo. */
  impact(now: number, impact: FpsImpact): void {
    this.impacts.impact(now, impact.hitPoint, impact.normal, impact.surface);
    this.decals.bulletHole(now, impact.hitPoint, impact.normal, impact.surface);
  }

  hit(now: number, event: FpsHitEvent, splat = true): void {
    this.blood.burst(now, event.point, event.dir, event.headshot, this.amount);
    if (splat) this.decals.bloodSplat(now, event.point, event.dir, event.headshot);
  }

  update(now: number, dt: number): void {
    this.tracers.update(now);
    this.blood.update(now, dt);
    this.impacts.update(now, dt);
    this.decals.update(now);
  }

  dispose(): void { this.tracers.dispose(); this.blood.dispose(); this.impacts.dispose(); this.decals.dispose(); }
}
