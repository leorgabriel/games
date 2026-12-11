import { performance } from "node:perf_hooks";

/**
 * Relógio do servidor FPS, em milissegundos: hora de parede fixada na partida do processo e
 * avançada pelo relógio monotônico. Não salta com ajustes do relógio do sistema (NTP), e é
 * a mesma base do laço de ticks: o instante de um tick (`snapshot.at`), os prazos de recarga,
 * proteção e fim de partida e a compensação de latência falam todos a mesma língua.
 */
const wallBase = Date.now() - performance.now();

export const FPS_TICK_MS = 1000 / 60;

/** Agora no relógio do servidor. */
export const fpsNow = (): number => wallBase + performance.now();

/** Converte um instante de `performance.now()` do servidor para o relógio do servidor. */
export const fpsClockAt = (perfMs: number): number => wallBase + perfMs;
