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

/** Acabamentos do modelo da AK (madeira ou polímero), definidos em build-ak74.mjs. */
export const AK_SKINS = [
  { id: "classica", label: "Madeira clássica", swatch: "#b5561f" },
  { id: "gasta", label: "Madeira gasta", swatch: "#7a5634" },
  { id: "polimero", label: "Polímero preto", swatch: "#2a2b2c" },
  { id: "ameixa", label: "Polímero ameixa", swatch: "#5a1420" },
  { id: "marrom", label: "Polímero marrom", swatch: "#3d2419" },
] as const;
export type FpsAkSkin = (typeof AK_SKINS)[number]["id"];

/**
 * Perfis de imagem. Todos ajustam a resolução sozinhos para segurar a taxa de quadros:
 * quando o FPS cai abaixo de ~50, a cena passa a ser desenhada com menos pixels (a interface
 * continua nítida) e volta a subir quando sobra folga. Trocar de perfil recria o renderizador.
 */
export const FPS_QUALITIES = [
  // `pbrMap`: o mapa (caixas e chão, a maior parte da tela) com material PBR. As superfícies são
  // foscas, então o Lambert fica quase igual e custa ~30% menos por pixel. Armas e soldados
  // continuam sempre com o material completo.
  { id: "alta", label: "Alta", antialias: true, maxPixelRatio: 1.5, startScale: 1, minScale: 0.8, hrtf: true, pbrMap: true },
  { id: "equilibrada", label: "Equilibrada", antialias: true, maxPixelRatio: 1, startScale: 1, minScale: 0.6, hrtf: true, pbrMap: false },
  { id: "desempenho", label: "Desempenho", antialias: false, maxPixelRatio: 1, startScale: 0.85, minScale: 0.5, hrtf: false, pbrMap: false },
] as const;
export type FpsQuality = (typeof FPS_QUALITIES)[number]["id"];
export type FpsQualityPreset = (typeof FPS_QUALITIES)[number];
export const qualityPreset = (id: FpsQuality): FpsQualityPreset => FPS_QUALITIES.find((item) => item.id === id) ?? FPS_QUALITIES[1];

export type FpsSettings = {
  /** Mesma escala do CS:GO/CS2: dá para colar o valor de `sensitivity` de lá. */
  sensitivity: number;
  /** Multiplicador com a luneta, como `zoom_sensitivity_ratio_mouse`. */
  zoomSensitivity: number;
  /** Lê o mouse sem a aceleração do sistema (como `m_rawinput 1`), onde o navegador permitir. */
  rawInput: boolean;
  /** Só para mostrar quantos centímetros de mouse dão uma volta completa. */
  dpi: number;
  volume: number; fov: number; showStats: boolean; crosshair: FpsCrosshair; akSkin: FpsAkSkin;
  quality: FpsQuality;
  /** Voz anunciando "Headshot!" quando um tiro seu na cabeça mata. */
  announcer: boolean;
  /** Números de dano flutuando no ponto do acerto. */
  damageNumbers: boolean;
};

/** `m_yaw`/`m_pitch` do Source: graus girados por contagem do mouse com sensibilidade 1. */
const SOURCE_DEGREES_PER_COUNT = 0.022;

export function radiansPerCount(sensitivity: number): number {
  return sensitivity * SOURCE_DEGREES_PER_COUNT * Math.PI / 180;
}

/** Centímetros de mouse para girar 360°, a medida usada para comparar sensibilidade entre jogos. */
export function centimetersPer360(sensitivity: number, dpi: number): number {
  return 360 / (sensitivity * SOURCE_DEGREES_PER_COUNT) / dpi * 2.54;
}

/** Versões antigas guardavam radianos por pixel; 0,0022 era o padrão (equivale a 5,7 no CS:GO, rápido demais). */
const LEGACY_DEFAULT = 0.0022;
function loadSensitivity(saved: unknown): number {
  if (!Number.isFinite(saved)) return defaultFpsSettings.sensitivity;
  let value = saved as number;
  if (value < 0.05) value = value === LEGACY_DEFAULT ? defaultFpsSettings.sensitivity : value * 180 / Math.PI / SOURCE_DEGREES_PER_COUNT;
  return range(Math.round(value * 100) / 100, 0.1, 10, defaultFpsSettings.sensitivity);
}

export const defaultFpsSettings: FpsSettings = {
  sensitivity: 2.5,
  zoomSensitivity: 1,
  rawInput: true,
  dpi: 800,
  volume: 0.35,
  fov: 90,
  showStats: true,
  crosshair: { color: "#4ade80", size: 7, thickness: 2, gap: 4, dot: false, dynamic: true },
  akSkin: "classica",
  quality: "equilibrada",
  announcer: true,
  damageNumbers: true,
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
      sensitivity: loadSensitivity(saved?.sensitivity),
      zoomSensitivity: range(saved?.zoomSensitivity, 0.3, 3, defaultFpsSettings.zoomSensitivity),
      rawInput: typeof saved?.rawInput === "boolean" ? saved.rawInput : defaultFpsSettings.rawInput,
      dpi: Math.round(range(saved?.dpi, 100, 32000, defaultFpsSettings.dpi)),
      volume: range(saved?.volume, 0, 1, defaultFpsSettings.volume),
      fov: range(saved?.fov, 65, 110, defaultFpsSettings.fov),
      showStats: typeof saved?.showStats === "boolean" ? saved.showStats : defaultFpsSettings.showStats,
      crosshair: loadCrosshair(saved?.crosshair),
      akSkin: AK_SKINS.some((skin) => skin.id === saved?.akSkin) ? saved!.akSkin as FpsAkSkin : defaultFpsSettings.akSkin,
      quality: FPS_QUALITIES.some((item) => item.id === saved?.quality) ? saved!.quality as FpsQuality : defaultFpsSettings.quality,
      announcer: typeof saved?.announcer === "boolean" ? saved.announcer : defaultFpsSettings.announcer,
      damageNumbers: typeof saved?.damageNumbers === "boolean" ? saved.damageNumbers : defaultFpsSettings.damageNumbers,
    };
  } catch { return defaultFpsSettings; }
}

export function saveFpsSettings(settings: FpsSettings): void {
  try { localStorage.setItem("fps-settings", JSON.stringify(settings)); } catch { /* o navegador pode ter o armazenamento desativado */ }
}
