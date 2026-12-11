import type { FpsBox, FpsMapId, FpsTeam } from "./map.js";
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
export type FpsFeedEntry = { id: number; actor: string; target: string; actorTeam: FpsTeam; targetTeam: FpsTeam; weapon: FpsWeaponId; headshot: boolean; at: number };
export type FpsMatch = {
  /** Instantes no relógio do servidor (ver `FpsRoomView.serverNow` e `FpsSnapshot.at`). */
  countdownEndsAt?: number; endsAt?: number;
  /** Abates de cada time na partida (mata-mata em equipe). Persistente: quem sai não leva os pontos. */
  teamScore: FpsTeamScore;
  feed: FpsFeedEntry[];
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
  /** Relógio do servidor no envio: o cliente converte prazos (contagem, fim da partida). */
  serverNow: number;
};

export type FpsInputPacket = {
  seq: number;
  input: FpsInput;
  pitch: number;
};

export type FpsVec3 = { x: number; y: number; z: number };

/* ============================================================================================
 * PROTOCOLO DE SNAPSHOT E EVENTOS (servidor -> cliente, evento socket.io "snapshot", 60 Hz)
 * ============================================================================================
 *
 * Relógio: todo instante (`at`, `until`, `protectedUntil`, `reloadUntil`, `deployUntil`,
 * `nextFireAt`, `respawnAt`, `match.endsAt`...) está em milissegundos do RELÓGIO DO SERVIDOR
 * (`fpsNow()` em games/fps/server/fps-clock.ts). O cliente nunca compara isso com Date.now()
 * nem com performance.now(): usa `NetClock` (client/src/games/fps/netClock.ts), que estima o
 * deslocamento a partir de `snapshot.at` e converte com `toLocal()` / `serverNow()`.
 *
 * Um snapshot por tick (60 Hz), por destinatário:
 * - `tick`/`at`: número e instante ideal do tick simulado.
 * - `players`: estado dinâmico de todos (inclusive o próprio), com velocidade e `grounded`.
 * - `roster`: nome, cor, time e estatísticas; SÓ vem quando algo mudou para aquele socket
 *   (e no primeiro snapshot depois de "resync"). O cliente guarda o último recebido.
 * - `events`: fila de eventos acontecidos desde o snapshot anterior, em ordem. Cada evento tem
 *   `id` crescente por partida, `tick` e `at`. Nada de "slot único": tiros que acertam,
 *   tiros de bots e várias mortes no mesmo tick chegam todos.
 * - `self`/`combat`: só do destinatário (corpo autoritativo para a reconciliação e o HUD).
 *
 * Eventos (FpsEvent), pensados para efeitos visuais (sangue, decalques, hitmarker, recuo
 * do alvo, kill feed, números de dano):
 * - shot:    um por disparo (gatilho), de qualquer atirador (bots incluídos). `from` é o olho
 *            do atirador (origem real do raio), `dir` a direção do primeiro projétil.
 *            `hitPoint`/`normal`/`surface` descrevem onde o primeiro projétil parou:
 *              surface = material da caixa do mapa ("sand", "stone", ...), "ground" (chão),
 *              "player" (corpo; ver o evento hit com o mesmo `shotId`) ou null (alcance
 *              máximo sem acertar nada; `normal` null e `hitPoint` no fim do alcance).
 *            Escopeta: `pellets` traz todos os projéteis (o primeiro repete o principal).
 *            Faca: `weapon` "knife", `heavy` no golpe forte.
 * - hit:     um por projétil que acertou alguém. `point` é o ponto de entrada no corpo,
 *            `dir` a direção do projétil (unitária), `damage` o dano na vida, `armorDamage`
 *            o que o colete absorveu, `health`/`armor` o que restou, `killed` se este acerto
 *            matou. `shotId` liga ao evento shot (somar o dano de um disparo de escopeta).
 * - kill:    morte de `victim` por `killer`, com arma, headshot e times (alimenta o feed).
 * - reload:  início de recarga (`until` no relógio do servidor).
 * - weapon:  troca de arma confirmada (para o saque no avatar remoto).
 * - respawn: renascimento, com posição, yaw e fim da proteção.
 */
export type FpsSurface = FpsBox["material"] | "ground";
export type FpsImpact = { hitPoint: FpsVec3; normal: FpsVec3 | null; surface: FpsSurface | "player" | null; victim?: string };
type FpsEventBase = { id: number; tick: number; at: number };
export type FpsShotEvent = FpsEventBase & FpsImpact & {
  type: "shot"; shooter: string; weapon: FpsWeaponId; heavy?: boolean;
  from: FpsVec3; dir: FpsVec3;
  pellets?: FpsImpact[];
};
export type FpsHitEvent = FpsEventBase & {
  type: "hit"; shotId: number; shooter: string; victim: string; weapon: FpsWeaponId;
  damage: number; armorDamage: number; region: FpsHitRegion; headshot: boolean;
  point: FpsVec3; dir: FpsVec3; health: number; armor: number; killed: boolean;
};
export type FpsKillEvent = FpsEventBase & {
  type: "kill"; killer: string; victim: string; weapon: FpsWeaponId; headshot: boolean; killerTeam: FpsTeam; victimTeam: FpsTeam;
};
export type FpsReloadEvent = FpsEventBase & { type: "reload"; actor: string; weapon: FpsWeaponId; until: number };
export type FpsWeaponEvent = FpsEventBase & { type: "weapon"; actor: string; weapon: FpsWeaponId };
export type FpsRespawnEvent = FpsEventBase & { type: "respawn"; actor: string; x: number; y: number; z: number; yaw: number; protectedUntil: number };
export type FpsEvent = FpsShotEvent | FpsHitEvent | FpsKillEvent | FpsReloadEvent | FpsWeaponEvent | FpsRespawnEvent;

/** Estado dinâmico de um jogador; posições com 3 casas e velocidades com 2 (o suficiente para interpolar). */
export type FpsSnapshotPlayer = {
  id: string;
  connected: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  pitch: number;
  crouched: boolean;
  grounded: boolean;
  /** Andando com Shift: usado para silenciar os passos que os outros ouvem. */
  walking: boolean;
  health: number;
  armor: number;
  alive: boolean;
  protectedUntil: number;
  weapon: FpsWeaponId;
};

/** Dados que mudam pouco: só vão no snapshot quando mudam. */
export type FpsRosterEntry = {
  id: string; name: string; color: string; team: FpsTeam; isBot?: boolean; connected: boolean;
  kills: number; deaths: number; headshots: number; shots: number; hits: number;
};

export type FpsAmmoState = Record<FpsWeaponId, { magazine: number; reserve: number }>;

export type FpsSnapshot = {
  tick: number;
  /** Instante ideal do tick no relógio do servidor. */
  at: number;
  players: FpsSnapshotPlayer[];
  roster?: FpsRosterEntry[];
  events: FpsEvent[];
  /** `duck`: agachamento suavizado (0..1) usado na altura do olho do tiro. */
  self: { body: FpsBody; lastSeq: number; duck: number };
  combat: {
    health: number;
    armor: number;
    helmet: boolean;
    alive: boolean;
    protectedUntil: number;
    weapon: FpsWeaponId;
    /** Última troca de arma (seq) processada: o cliente só aceita `weapon` com ack >= seq local. */
    weaponAck: number;
    /** Último disparo (seq) processado, aceito ou não: munição prevista = pente - (seq local - ack). */
    fireAck: number;
    ammo: FpsAmmoState;
    /** Índice do tiro no padrão de recuo, para o cliente reconciliar a previsão. */
    shotIndex: number;
    scopeLevel: number;
    /** Escolha para a próxima vida. */
    loadout: FpsLoadout;
    /** O que está equipado nesta vida (teclas 1/2/3). */
    equipped: FpsLoadout;
    reloadUntil: number;
    deployUntil: number;
    nextFireAt: number;
    respawnAt: number;
    deaths: number;
    kills: number;
  };
};

/**
 * Ações de combate (cliente -> servidor, evento "combat").
 * `viewAt`: instante (relógio do servidor) em que o cliente desenhava os outros jogadores
 * quando atirou; o servidor rebobina os alvos para esse instante (no máximo 400 ms).
 * `seq` da troca de arma: confirmado em `combat.weaponAck`.
 */
export type FpsCombatAction =
  | { type: "fire"; seq: number; yaw: number; pitch: number; viewAt?: number; heavy?: boolean }
  | { type: "reload" }
  | { type: "weapon"; weapon: FpsWeaponId; seq?: number }
  | { type: "scope"; level: number }
  | { type: "loadout"; primary: FpsWeaponId };

export type FpsRoomSummary = {
  code: string;
  gameType: "fps";
  mapId: FpsMapId;
  occupied: number;
  maxPlayers: number;
};
