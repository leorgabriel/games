import type { FpsMapId, FpsTeam } from "./map.js";
import type { FpsBody, FpsInput } from "./movement.js";
import type { FpsHitRegion } from "./hitboxes.js";
import type { FpsLoadout, FpsWeaponId } from "./weapons.js";

export type FpsRoomConfig = {
  maxPlayers: number;
  durationMinutes: 3 | 5 | 10 | 15;
  killLimit: 0 | 10 | 20 | 30 | 40;
  botCount: number;
  botDifficulty: FpsBotDifficulty;
  mapId: FpsMapId;
};
export type FpsBotDifficulty = "facil" | "medio" | "dificil";

export type FpsMatchStats = { playerId: string; name: string; team: FpsTeam; kills: number; deaths: number; headshots: number; shots: number; accuracy: number };
export type FpsTeamScore = Record<FpsTeam, number>;
export type FpsMatch = {
  countdownEndsAt?: number; endsAt?: number;
  /** Abates de cada time na partida (mata-mata em equipe). */
  teamScore: FpsTeamScore;
  feed: { id: number; actor: string; target: string; actorTeam: FpsTeam; targetTeam: FpsTeam; weapon: FpsWeaponId; headshot: boolean; at: number }[];
  /** `winningTeam` nulo é empate; `winners` são os jogadores do time vencedor. */
  result?: { winners: string[]; winningTeam: FpsTeam | null; teamScore: FpsTeamScore; leaderboard: FpsMatchStats[] };
};
export type FpsChatMessage = { id: string; name: string; text: string; at: number };

export type FpsPlayer = {
  id: string;
  token: string;
  name: string;
  ready: boolean;
  connected: boolean;
  color: string;
  team: FpsTeam;
  isBot?: boolean;
};

export type FpsRoomView = {
  code: string;
  host: boolean;
  phase: "lobby" | "countdown" | "playing" | "finished";
  config: FpsRoomConfig;
  match?: FpsMatch;
  players: Omit<FpsPlayer, "token">[];
  myIndex: number;
  myId: string;
};

export type FpsInputPacket = {
  seq: number;
  input: FpsInput;
  pitch: number;
};

export type FpsSnapshotPlayer = {
  id: string;
  name: string;
  color: string;
  team: FpsTeam;
  isBot?: boolean;
  connected: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouched: boolean;
  /** Andando com Shift: usado para silenciar os passos que os outros ouvem. */
  walking: boolean;
  health: number;
  armor: number;
  alive: boolean;
  protectedUntil: number;
  weapon: FpsWeaponId;
  event?: FpsCombatEvent;
  kills: number;
  deaths: number;
  headshots: number;
  shots: number;
  hits: number;
};

export type FpsAmmoState = Record<FpsWeaponId, { magazine: number; reserve: number }>;

export type FpsSnapshot = {
  tick: number;
  at: number;
  players: FpsSnapshotPlayer[];
  self: { body: FpsBody; lastSeq: number };
  combat: {
    health: number;
    armor: number;
    helmet: boolean;
    alive: boolean;
    protectedUntil: number;
    weapon: FpsWeaponId;
    ammo: FpsAmmoState;
    /** Índice do tiro no padrão de recuo, para o cliente reconciliar a previsão. */
    shotIndex: number;
    scopeLevel: number;
    loadout: FpsLoadout;
    reloadUntil: number;
    deaths: number;
    kills: number;
    event?: FpsCombatEvent;
  };
};

export type FpsCombatEvent = { id: number; type: "shot" | "hit" | "headshot" | "kill" | "death" | "reload" | "respawn" | "knife"; actorId: string; targetId?: string; damage?: number; region?: FpsHitRegion; weapon?: FpsWeaponId; at: number };

export type FpsCombatAction =
  | { type: "fire"; seq: number; yaw: number; pitch: number; shotAt: number; heavy?: boolean }
  | { type: "reload" }
  | { type: "weapon"; weapon: FpsWeaponId }
  | { type: "scope"; level: number }
  | { type: "loadout"; primary: FpsWeaponId };

export type FpsRoomSummary = {
  code: string;
  gameType: "fps";
  mapId: FpsMapId;
  occupied: number;
  maxPlayers: number;
};
