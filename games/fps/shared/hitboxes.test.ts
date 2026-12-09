import { describe, expect, it } from "vitest";
import { chestHeight, eyeHeight, HIT_MULTIPLIERS, raycastPlayer } from "./hitboxes";
import { FPS_PHYSICS } from "./movement";

/**
 * Com yaw = 0 o jogador olha para -z, então o tiro de frente parte de z menor
 * em direção a +z. O alvo fica sempre a 3 m, e `offsetX` desloca a mira lateralmente.
 */
const shoot = (height: number, pose: { yaw: number; crouched?: boolean }, offsetX = 0) =>
  raycastPlayer({ x: offsetX, y: height, z: 0 }, { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: 3, yaw: pose.yaw, crouched: pose.crouched ?? false }, 20);

describe("hitboxes por região", () => {
  it("acerta cabeça, peito, abdômen e pernas conforme a altura", () => {
    expect(shoot(1.7, { yaw: 0 })?.region).toBe("head");
    expect(shoot(1.33, { yaw: 0 })?.region).toBe("chest");
    expect(shoot(0.98, { yaw: 0 })?.region).toBe("stomach");
    expect(shoot(0.4, { yaw: 0 })?.region).toBe("leg");
  });

  it("acerta os braços fora da largura do tronco", () => {
    expect(shoot(1.28, { yaw: 0 }, 0.33)?.region).toBe("arm");
    expect(shoot(1.28, { yaw: 0 }, 0.0)?.region).toBe("chest");
  });

  it("as caixas giram com o corpo: o tronco é mais largo que fundo", () => {
    // 0,20 m de desvio lateral acerta o alvo de frente (meia largura 0,23)
    // e passa raspando quando ele está de perfil (meia profundidade 0,16).
    expect(shoot(1.33, { yaw: 0 }, 0.2)?.region).toBe("chest");
    expect(shoot(1.33, { yaw: Math.PI / 2 }, 0.2)).toBeNull();
  });

  it("acerta pelas costas igual que de frente", () => {
    const frente = shoot(1.33, { yaw: 0 });
    const costas = shoot(1.33, { yaw: Math.PI });
    expect(frente?.region).toBe("chest");
    expect(costas?.region).toBe("chest");
    expect(costas?.distance).toBeCloseTo(frente!.distance, 6);
  });

  it("agachado, a cabeça desce e o tronco encolhe", () => {
    expect(shoot(1.7, { yaw: 0, crouched: true })).toBeNull();
    const squash = FPS_PHYSICS.crouchingHeight / FPS_PHYSICS.standingHeight;
    expect(shoot(1.7 * squash, { yaw: 0, crouched: true })?.region).toBe("head");
  });

  it("não acerta nada acima da cabeça nem abaixo dos pés", () => {
    expect(shoot(2.2, { yaw: 0 })).toBeNull();
    expect(shoot(-0.3, { yaw: 0 })).toBeNull();
  });

  it("um tiro na linha do meio não passa entre as pernas", () => {
    expect(shoot(0.3, { yaw: 0 }, 0)?.region).toBe("leg");
    expect(shoot(0.3, { yaw: 0 }, 0.05)?.region).toBe("leg");
  });

  it("devolve o acerto mais próximo do atirador", () => {
    // A face frontal do tronco fica a 3 m menos a meia profundidade.
    expect(shoot(1.33, { yaw: 0 })!.distance).toBeCloseTo(3 - 0.16, 2);
  });

  it("usa os multiplicadores do CS 1.6", () => {
    expect(HIT_MULTIPLIERS.head).toBe(4);
    expect(HIT_MULTIPLIERS.stomach).toBeGreaterThan(HIT_MULTIPLIERS.chest);
    expect(HIT_MULTIPLIERS.leg).toBeLessThan(HIT_MULTIPLIERS.chest);
  });

  it("a altura do olho e do peito acompanham o agachamento", () => {
    expect(eyeHeight(false)).toBe(FPS_PHYSICS.eyeStanding);
    expect(eyeHeight(true)).toBe(FPS_PHYSICS.eyeCrouching);
    expect(chestHeight(true)).toBeLessThan(chestHeight(false));
  });
});
