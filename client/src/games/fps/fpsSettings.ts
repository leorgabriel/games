export const CROSSHAIR_COLORS = ["#4ade80", "#e9edf0", "#f2c14b", "#6cc5ff", "#ff6b6b"] as const;
export type FpsCrosshairColor = (typeof CROSSHAIR_COLORS)[number];

export type FpsCrosshair = {
  color: FpsCrosshairColor;
  /** Comprimento de cada traço, em pixels. */
  size: number;
  thickness: number;
  /** Abertura mínima do centro, em pixels. */
  gap: number;
  dot: boolean;
  /** Abre e fecha conforme a imprecisão real da arma. */
  dynamic: boolean;
};

export type FpsSettings = { sensitivity: number; volume: number; fov: number; showStats: boolean; crosshair: FpsCrosshair };

export const defaultFpsSettings: FpsSettings = {
  sensitivity: 0.0022,
  volume: 0.35,
  fov: 90,
  showStats: true,
  crosshair: { color: "#4ade80", size: 7, thickness: 2, gap: 4, dot: false, dynamic: true },
};

const range = (value: unknown, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, value as number)) : fallback;

function loadCrosshair(saved: Partial<FpsCrosshair> | undefined): FpsCrosshair {
  const base = defaultFpsSettings.crosshair;
  return {
    color: CROSSHAIR_COLORS.includes(saved?.color as FpsCrosshairColor) ? saved!.color as FpsCrosshairColor : base.color,
    size: range(saved?.size, 2, 20, base.size),
    thickness: range(saved?.thickness, 1, 6, base.thickness),
    gap: range(saved?.gap, 0, 20, base.gap),
    dot: typeof saved?.dot === "boolean" ? saved.dot : base.dot,
    dynamic: typeof saved?.dynamic === "boolean" ? saved.dynamic : base.dynamic,
  };
}

export function loadFpsSettings(): FpsSettings {
  try {
    const saved = JSON.parse(localStorage.getItem("fps-settings") ?? "null") as Partial<FpsSettings> | null;
    return {
      sensitivity: range(saved?.sensitivity, 0.0005, 0.006, defaultFpsSettings.sensitivity),
      volume: range(saved?.volume, 0, 1, defaultFpsSettings.volume),
      fov: range(saved?.fov, 65, 110, defaultFpsSettings.fov),
      showStats: typeof saved?.showStats === "boolean" ? saved.showStats : defaultFpsSettings.showStats,
      crosshair: loadCrosshair(saved?.crosshair),
    };
  } catch { return defaultFpsSettings; }
}

export function saveFpsSettings(settings: FpsSettings): void {
  try { localStorage.setItem("fps-settings", JSON.stringify(settings)); } catch { /* o navegador pode ter o armazenamento desativado */ }
}
