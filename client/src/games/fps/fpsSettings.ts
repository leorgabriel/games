export type FpsSettings = { sensitivity: number; volume: number; fov: number; showStats: boolean };

export const defaultFpsSettings: FpsSettings = { sensitivity: 0.0022, volume: 0.35, fov: 78, showStats: true };

export function loadFpsSettings(): FpsSettings {
  try {
    const saved = JSON.parse(localStorage.getItem("fps-settings") ?? "null") as Partial<FpsSettings> | null;
    return {
      sensitivity: Number.isFinite(saved?.sensitivity) ? Math.max(0.0005, Math.min(0.006, saved!.sensitivity!)) : defaultFpsSettings.sensitivity,
      volume: Number.isFinite(saved?.volume) ? Math.max(0, Math.min(1, saved!.volume!)) : defaultFpsSettings.volume,
      fov: Number.isFinite(saved?.fov) ? Math.max(65, Math.min(100, saved!.fov!)) : defaultFpsSettings.fov,
      showStats: typeof saved?.showStats === "boolean" ? saved.showStats : defaultFpsSettings.showStats,
    };
  } catch { return defaultFpsSettings; }
}

export function saveFpsSettings(settings: FpsSettings): void {
  try { localStorage.setItem("fps-settings", JSON.stringify(settings)); } catch { /* storage can be disabled by the browser */ }
}
