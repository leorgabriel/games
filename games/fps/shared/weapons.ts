export type FpsWeaponId = "pistol" | "smg" | "rifle" | "shotgun" | "sniper";
export type FpsWeapon = { id: FpsWeaponId; name: string; damage: { head: number; body: number; legs: number }; magazine: number; reserve: number; reloadMs: number; fireMs: number; range: number; pellets: number };
export const FPS_WEAPONS: Record<FpsWeaponId, FpsWeapon> = {
  pistol: { id: "pistol", name: "Pistola", damage: { head: 70, body: 28, legs: 20 }, magazine: 12, reserve: 48, reloadMs: 1150, fireMs: 300, range: 55, pellets: 1 },
  smg: { id: "smg", name: "Submetralhadora", damage: { head: 42, body: 18, legs: 13 }, magazine: 30, reserve: 120, reloadMs: 1550, fireMs: 95, range: 48, pellets: 1 },
  rifle: { id: "rifle", name: "Fuzil", damage: { head: 95, body: 34, legs: 25 }, magazine: 30, reserve: 90, reloadMs: 1900, fireMs: 125, range: 85, pellets: 1 },
  shotgun: { id: "shotgun", name: "Escopeta", damage: { head: 18, body: 12, legs: 8 }, magazine: 8, reserve: 32, reloadMs: 2100, fireMs: 700, range: 24, pellets: 8 },
  sniper: { id: "sniper", name: "Precisão", damage: { head: 150, body: 85, legs: 55 }, magazine: 5, reserve: 20, reloadMs: 2200, fireMs: 1100, range: 120, pellets: 1 },
};
export const FPS_LOADOUT: FpsWeaponId[] = ["pistol", "smg", "rifle", "shotgun", "sniper"];
