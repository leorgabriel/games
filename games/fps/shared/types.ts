export type FpsRoomConfig = {
  maxPlayers: number;
  durationMinutes: 3 | 5 | 10 | 15;
  killLimit: 0 | 10 | 20 | 30 | 40;
  botCount: number;
  botDifficulty: FpsBotDifficulty;
  mapId: "patio";
};
export type FpsBotDifficulty = "facil" | "medio" | "dificil";

export type FpsMatchStats = { playerId: string; name: string; kills: number; deaths: number; headshots: number; shots: number; accuracy: number };
export type FpsMatch = { countdownEndsAt?: number; endsAt?: number; feed: { id: number; actor: string; target: string; weapon: import("./weapons.js").FpsWeaponId; headshot: boolean; at: number }[]; result?: { winners: string[]; leaderboard: FpsMatchStats[] } };
export type FpsChatMessage = { id: string; name: string; text: string; at: number };

export type FpsPlayer = {
  id: string;
  token: string;
  name: string;
  ready: boolean;
  connected: boolean;
  color: string;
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
  input: import("./movement.js").FpsInput;
  pitch: number;
};

export type FpsSnapshotPlayer = {
  id: string;
  name: string;
  color: string;
  connected: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouched: boolean;
  health: number;
  alive: boolean;
  protectedUntil: number;
  weapon: import("./weapons.js").FpsWeaponId;
  event?: FpsCombatEvent;
  kills: number;
  deaths: number;
  headshots: number;
  shots: number;
  hits: number;
};

export type FpsSnapshot = {
  tick: number;
  at: number;
  players: FpsSnapshotPlayer[];
  self: { body: import("./movement.js").FpsBody; lastSeq: number };
  combat: { health: number; alive: boolean; protectedUntil: number; weapon: import("./weapons.js").FpsWeaponId; ammo: Record<import("./weapons.js").FpsWeaponId, { magazine: number; reserve: number }>; deaths: number; kills: number; event?: FpsCombatEvent };
};

export type FpsCombatEvent = { id: number; type: "shot" | "hit" | "headshot" | "kill" | "death" | "reload" | "respawn"; actorId: string; targetId?: string; damage?: number; region?: "head" | "body" | "legs"; at: number };
export type FpsCombatAction = { type: "fire"; seq: number; yaw: number; pitch: number; shotAt: number } | { type: "reload" } | { type: "weapon"; weapon: import("./weapons.js").FpsWeaponId };

export type FpsRoomSummary = {
  code: string;
  gameType: "fps";
  mapId: FpsRoomConfig["mapId"];
  occupied: number;
  maxPlayers: number;
};
