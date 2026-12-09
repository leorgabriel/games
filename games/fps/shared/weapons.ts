export type FpsWeaponId = "ak47" | "m4a1" | "mp5" | "awp" | "deagle" | "glock" | "usp" | "knife";
export type FpsWeaponSlot = "primary" | "secondary" | "melee";

export type FpsWeapon = {
  id: FpsWeaponId;
  name: string;
  slot: FpsWeaponSlot;
  /** Dano no peito, sem armadura. As outras regiões multiplicam este valor. */
  damage: number;
  /** Quanto do dano atravessa o kevlar: dano à vida = dano * armorRatio / 2. */
  armorRatio: number;
  magazine: number;
  reserve: number;
  reloadMs: number;
  fireMs: number;
  range: number;
  pellets: number;
  automatic: boolean;
  /** Cone (rad) parado e agachado: a melhor precisão que a arma alcança. */
  baseSpread: number;
  /** Cone extra (rad) na velocidade máxima de corrida. */
  moveSpread: number;
  /** Cone extra (rad) por tiro consecutivo durante o spray. */
  spreadPerShot: number;
  /** Fator sobre o cone quando agachado e parado. */
  crouchFactor: number;
  /** Tempo sem atirar que zera o índice do spray. */
  recoilRecoverMs: number;
  /** Escala do padrão de recuo, em radianos por passo da tabela. */
  recoilScale: number;
  /** Campos de visão da luneta, em graus. Só a AWP tem. */
  zoom?: number[];
  /** Golpe forte da faca; pelas costas é execução. */
  heavyDamage?: number;
  heavyFireMs?: number;
};

export const FPS_WEAPONS: Record<FpsWeaponId, FpsWeapon> = {
  ak47: { id: "ak47", name: "AK-47", slot: "primary", damage: 36, armorRatio: 1.4, magazine: 30, reserve: 90, reloadMs: 2500, fireMs: 100, range: 85, pellets: 1, automatic: true,
    baseSpread: 0.0012, moveSpread: 0.085, spreadPerShot: 0.0022, crouchFactor: 0.7, recoilRecoverMs: 350, recoilScale: 0.0283 },
  m4a1: { id: "m4a1", name: "M4A1", slot: "primary", damage: 33, armorRatio: 1.4, magazine: 30, reserve: 90, reloadMs: 3100, fireMs: 90, range: 90, pellets: 1, automatic: true,
    baseSpread: 0.001, moveSpread: 0.075, spreadPerShot: 0.0017, crouchFactor: 0.7, recoilRecoverMs: 330, recoilScale: 0.024 },
  mp5: { id: "mp5", name: "MP5", slot: "primary", damage: 26, armorRatio: 1.5, magazine: 30, reserve: 120, reloadMs: 2600, fireMs: 80, range: 55, pellets: 1, automatic: true,
    baseSpread: 0.0016, moveSpread: 0.055, spreadPerShot: 0.0015, crouchFactor: 0.75, recoilRecoverMs: 300, recoilScale: 0.022 },
  awp: { id: "awp", name: "AWP", slot: "primary", damage: 115, armorRatio: 1.95, magazine: 10, reserve: 30, reloadMs: 2500, fireMs: 1460, range: 130, pellets: 1, automatic: false,
    baseSpread: 0.0002, moveSpread: 0.22, spreadPerShot: 0.02, crouchFactor: 0.5, recoilRecoverMs: 1200, recoilScale: 0.14, zoom: [40, 10] },
  deagle: { id: "deagle", name: "Desert Eagle", slot: "secondary", damage: 54, armorRatio: 1.4, magazine: 7, reserve: 35, reloadMs: 2200, fireMs: 225, range: 70, pellets: 1, automatic: false,
    baseSpread: 0.0018, moveSpread: 0.09, spreadPerShot: 0.009, crouchFactor: 0.7, recoilRecoverMs: 500, recoilScale: 0.029 },
  glock: { id: "glock", name: "Glock-18", slot: "secondary", damage: 25, armorRatio: 1.4, magazine: 20, reserve: 120, reloadMs: 2200, fireMs: 150, range: 50, pellets: 1, automatic: false,
    baseSpread: 0.0022, moveSpread: 0.07, spreadPerShot: 0.005, crouchFactor: 0.75, recoilRecoverMs: 400, recoilScale: 0.024 },
  usp: { id: "usp", name: "USP", slot: "secondary", damage: 34, armorRatio: 1.4, magazine: 12, reserve: 100, reloadMs: 2700, fireMs: 150, range: 55, pellets: 1, automatic: false,
    baseSpread: 0.0018, moveSpread: 0.075, spreadPerShot: 0.006, crouchFactor: 0.75, recoilRecoverMs: 420, recoilScale: 0.031 },
  // armorRatio 2 faz a lâmina ignorar o kevlar: a execução pelas costas mata mesmo com colete.
  knife: { id: "knife", name: "Faca", slot: "melee", damage: 25, armorRatio: 2, magazine: 0, reserve: 0, reloadMs: 0, fireMs: 400, range: 1.5, pellets: 1, automatic: false,
    baseSpread: 0, moveSpread: 0, spreadPerShot: 0, crouchFactor: 1, recoilRecoverMs: 0, recoilScale: 0, heavyDamage: 180, heavyFireMs: 1100 },
};

export const FPS_PRIMARIES: FpsWeaponId[] = ["ak47", "m4a1", "awp", "mp5"];
export const FPS_SECONDARIES: FpsWeaponId[] = ["deagle", "glock", "usp"];

export type FpsLoadout = { primary: FpsWeaponId; secondary: FpsWeaponId };
export const FPS_DEFAULT_LOADOUT: FpsLoadout = { primary: "ak47", secondary: "usp" };

export const isPrimary = (id: FpsWeaponId) => FPS_PRIMARIES.includes(id);
export const isSecondary = (id: FpsWeaponId) => FPS_SECONDARIES.includes(id);

/** Armas que o jogador carrega, na ordem das teclas 1, 2 e 3. */
export const loadoutWeapons = (loadout: FpsLoadout): FpsWeaponId[] => [loadout.primary, loadout.secondary, "knife"];

export function normalizeLoadout(value: unknown): FpsLoadout {
  const candidate = (value ?? {}) as Partial<FpsLoadout>;
  return {
    primary: isPrimary(candidate.primary as FpsWeaponId) ? candidate.primary as FpsWeaponId : FPS_DEFAULT_LOADOUT.primary,
    secondary: isSecondary(candidate.secondary as FpsWeaponId) ? candidate.secondary as FpsWeaponId : FPS_DEFAULT_LOADOUT.secondary,
  };
}

/** Kevlar completo a cada renascimento: todos começam com 100 de armadura e capacete. */
export const FPS_ARMOR = { full: 100, helmet: true, bonus: 0.5 } as const;

/**
 * Dano que chega à vida e quanto a armadura absorve, pela fórmula do CS 1.6.
 * Com `armorRatio / 2` o comportamento clássico aparece sozinho: a AK mata de um tiro
 * na cabeça mesmo com capacete (144 * 0,7 = 100,8), a M4 e a MP5 não.
 */
export function applyArmor(damage: number, weapon: FpsWeapon, armor: number, helmet: boolean, isHead: boolean): { health: number; armor: number } {
  if (armor <= 0 || (isHead && !helmet)) return { health: damage, armor: 0 };
  const ratio = weapon.armorRatio / 2;
  let toHealth = damage * ratio;
  let absorbed = (damage - toHealth) * FPS_ARMOR.bonus;
  if (absorbed > armor) { absorbed = armor; toHealth = damage - absorbed / FPS_ARMOR.bonus; }
  return { health: Math.max(0, toHealth), armor: absorbed };
}
