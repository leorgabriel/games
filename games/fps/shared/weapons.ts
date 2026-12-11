/** Arsenal: os ids ficam estáveis (o modelo da AWP é o de um CheyTac M200, a escopeta é a Remington 31). */
export type FpsWeaponId = "ak47" | "m4a1" | "awp" | "shotgun" | "knife";
export type FpsWeaponSlot = "primary" | "melee";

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
  /**
   * Coice visual (rad): sacode a vista para cima e volta sozinho, como o punch angle do
   * Counter-Strike. Não entra na direção da bala — o tiro sai onde a mira estava —, serve
   * para a arma ter peso na tela. É por isso que a AWP parece dar um tranco e a M4 não.
   */
  punch: number;
  /** Mecânica entre tiros, mostrada e ouvida a cada disparo: ferrolho ou bomba. */
  action?: "bolt" | "pump";
  /** Campos de visão da luneta, em graus. Só a AWP tem. */
  zoom?: number[];
  /** Golpe forte da faca; pelas costas é execução. */
  heavyDamage?: number;
  heavyFireMs?: number;
  /** Tempo de saque: depois de trocar para esta arma, só atira passado este tempo. */
  deployMs: number;
  /** Cone extra (rad) sem a luneta, nas armas que têm zoom: a AWP sem mira é loteria. */
  unscopedSpread?: number;
};

export const FPS_WEAPONS: Record<FpsWeaponId, FpsWeapon> = {
  ak47: { id: "ak47", name: "AK-74", slot: "primary", damage: 36, armorRatio: 1.4, magazine: 30, reserve: 90, reloadMs: 2500, fireMs: 100, range: 85, pellets: 1, automatic: true,
    baseSpread: 0.0012, moveSpread: 0.085, spreadPerShot: 0.0022, crouchFactor: 0.7, recoilRecoverMs: 350, recoilScale: 0.0283, punch: 0.013, deployMs: 450 },
  m4a1: { id: "m4a1", name: "M4", slot: "primary", damage: 33, armorRatio: 1.4, magazine: 30, reserve: 90, reloadMs: 3100, fireMs: 90, range: 90, pellets: 1, automatic: true,
    baseSpread: 0.001, moveSpread: 0.075, spreadPerShot: 0.0017, crouchFactor: 0.7, recoilRecoverMs: 330, recoilScale: 0.024, punch: 0.011, deployMs: 450 },
  // Ferrolho manual: o `fireMs` longo e o `punch` alto são o preço de cada tiro. Insistir rápido
  // joga a mira para cima pelo padrão de `recoil.ts`, então o segundo tiro seguido é perdido.
  awp: { id: "awp", name: "AWP", slot: "primary", damage: 115, armorRatio: 1.95, magazine: 7, reserve: 28, reloadMs: 3000, fireMs: 1460, range: 140, pellets: 1, automatic: false,
    baseSpread: 0.0002, moveSpread: 0.22, spreadPerShot: 0.02, crouchFactor: 0.5, recoilRecoverMs: 1200, recoilScale: 0.14, punch: 0.058, action: "bolt", zoom: [40, 10], deployMs: 1100, unscopedSpread: 0.07 },
  // Escopeta de bomba: 9 bagos de 24 por disparo, abertos num cone fixo. De perto derruba,
  // longe espalha (o alcance curto corta os bagos perdidos).
  shotgun: { id: "shotgun", name: "Remington 31", slot: "primary", damage: 24, armorRatio: 1, magazine: 6, reserve: 30, reloadMs: 3200, fireMs: 880, range: 32, pellets: 9, automatic: false,
    baseSpread: 0.05, moveSpread: 0.03, spreadPerShot: 0, crouchFactor: 0.85, recoilRecoverMs: 900, recoilScale: 0.05, punch: 0.046, action: "pump", deployMs: 600 },
  // armorRatio 2 faz a lâmina ignorar o kevlar: a execução pelas costas mata mesmo com colete.
  knife: { id: "knife", name: "Karambit", slot: "melee", damage: 25, armorRatio: 2, magazine: 0, reserve: 0, reloadMs: 0, fireMs: 400, range: 1.5, pellets: 1, automatic: false,
    baseSpread: 0, moveSpread: 0, spreadPerShot: 0, crouchFactor: 1, recoilRecoverMs: 0, recoilScale: 0, punch: 0, heavyDamage: 180, heavyFireMs: 1100, deployMs: 300 },
};

export const FPS_PRIMARIES: FpsWeaponId[] = ["ak47", "m4a1", "awp", "shotgun"];

/** Sem pistolas: cada um carrega uma arma principal e a faca. */
export type FpsLoadout = { primary: FpsWeaponId };
export const FPS_DEFAULT_LOADOUT: FpsLoadout = { primary: "ak47" };

export const isPrimary = (id: FpsWeaponId) => FPS_PRIMARIES.includes(id);

/** Armas que o jogador carrega: tecla 1 a principal; 2 ou 3 a faca. */
export const loadoutWeapons = (loadout: FpsLoadout): FpsWeaponId[] => [loadout.primary, "knife"];
export const weaponForKey = (loadout: FpsLoadout, digit: number): FpsWeaponId | undefined =>
  digit === 1 ? loadout.primary : digit === 2 || digit === 3 ? "knife" : undefined;

export function normalizeLoadout(value: unknown): FpsLoadout {
  const candidate = (value ?? {}) as Partial<FpsLoadout>;
  return { primary: isPrimary(candidate.primary as FpsWeaponId) ? candidate.primary as FpsWeaponId : FPS_DEFAULT_LOADOUT.primary };
}

/** Kevlar completo a cada renascimento: todos começam com 100 de armadura e capacete. */
export const FPS_ARMOR = { full: 100, helmet: true, bonus: 0.5 } as const;

/**
 * Dano que chega à vida e quanto a armadura absorve, pela fórmula do CS 1.6.
 * Com `armorRatio / 2` o comportamento clássico aparece sozinho: a AK mata de um tiro
 * na cabeça mesmo com capacete (144 * 0,7 = 100,8), a M4 não.
 */
export function applyArmor(damage: number, weapon: FpsWeapon, armor: number, helmet: boolean, isHead: boolean): { health: number; armor: number } {
  if (armor <= 0 || (isHead && !helmet)) return { health: damage, armor: 0 };
  const ratio = weapon.armorRatio / 2;
  let toHealth = damage * ratio;
  let absorbed = (damage - toHealth) * FPS_ARMOR.bonus;
  if (absorbed > armor) { absorbed = armor; toHealth = damage - absorbed / FPS_ARMOR.bonus; }
  return { health: Math.max(0, toHealth), armor: absorbed };
}
