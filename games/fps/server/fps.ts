import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Server, Socket } from "socket.io";
import type { FpsCombatAction, FpsPlayer, FpsRoomConfig, FpsRoomSummary, FpsRoomView, FpsMatch } from "../shared/types.js";
import {
  advanceFpsWorld, applyFpsLoadout, combatAction, createFpsWorld, fpsRoster, fpsSnapshot, fpsSnapshotPlayers, queueFpsInput,
  removeFpsActor, resetFpsActorInput, takeFpsEvents, type FpsWorld,
} from "./fps-world.js";
import { advanceFpsBots, botLoadout, createFpsBotBrains, type FpsBotBrain } from "./fps-bots.js";
import { buildFpsMatchResult, fpsTeamScore } from "./fps-match.js";
import { FPS_TICK_MS, fpsClockAt, fpsNow } from "./fps-clock.js";
import { FPS_MAP_IDS, fpsMap, type FpsMapId, type FpsTeam } from "../shared/map.js";
import { normalizeLoadout } from "../shared/weapons.js";

type FpsRoom = {
  code: string; hostToken: string; phase: FpsRoomView["phase"]; config: FpsRoomConfig; players: FpsPlayer[];
  sockets: Map<string, string>; offlineAt: Map<string, number>; world?: FpsWorld; match?: FpsMatch; botBrains?: Map<string, FpsBotBrain>;
  /** Último roster enviado a cada socket: o snapshot só leva nome/cor/estatísticas quando mudam. */
  rosterSent: Map<string, string>;
  /** Versão do feed do mundo já copiada para `match` (o abate de bot passa pelo mesmo caminho). */
  feedVersion: number;
};
const colors = ["#e9be77", "#80d2bd", "#e98578", "#9eb9ef", "#d9a4e9", "#c9d778", "#efa980", "#a4ddd0", "#d9bb9b", "#b6b6eb"];
const clean = (value: unknown, max: number) => String(value ?? "").trim().replace(/[<>]/g, "").slice(0, max);
const maxRooms = Math.max(1, Math.min(50, Number(process.env.FPS_MAX_ROOMS) || 12));
/** Time com menos gente (empate vai para o CT): quem entra equilibra a sala. */
const smallerTeam = (players: FpsPlayer[]): FpsTeam => players.filter((p) => p.team === "ct").length <= players.filter((p) => p.team === "tr").length ? "ct" : "tr";
const validMap = (value: unknown): value is FpsMapId => FPS_MAP_IDS.includes(value as FpsMapId);
const COMBAT_TYPES = new Set(["fire", "reload", "weapon", "scope", "loadout"]);

export function setupFps(io: Server): void {
  const namespace = io.of("/fps");
  const rooms = new Map<string, FpsRoom>();
  const list = (): FpsRoomSummary[] => [...rooms.values()].filter((room) => room.phase === "lobby").map((room) => ({ code: room.code, gameType: "fps", mapId: room.config.mapId, occupied: room.players.length, maxPlayers: room.config.maxPlayers }));
  const publishRooms = () => namespace.emit("rooms", list());
  const publishRoom = (room: FpsRoom) => {
    const serverNow = fpsNow();
    for (const [token, socketId] of room.sockets) {
      const state: FpsRoomView = { code: room.code, host: room.hostToken === token, phase: room.phase, config: room.config, match: room.match,
        players: room.players.map(({ token: _token, ...player }) => player), myIndex: room.players.findIndex((player) => player.token === token),
        myId: room.players.find((player) => player.token === token)?.id ?? "", serverNow };
      namespace.to(socketId).emit("state", state);
    }
    publishRooms();
  };
  const findByToken = (token: string) => [...rooms.values()].find((room) => room.players.some((player) => player.token === token));
  /** O anfitrião passa para outro humano conectado quando sai ou cai (senão a sala fica sem quem inicie). */
  const handOffHost = (room: FpsRoom, leavingToken: string) => {
    if (room.hostToken !== leavingToken) return;
    const next = room.players.find((player) => !player.isBot && player.connected && player.token !== leavingToken)
      ?? room.players.find((player) => !player.isBot && player.token !== leavingToken);
    if (next) room.hostToken = next.token;
  };
  const dropPlayer = (room: FpsRoom, token: string) => {
    const leaving = room.players.find((player) => player.token === token);
    if (leaving && room.world) removeFpsActor(room.world, leaving);
    room.players = room.players.filter((player) => player.token !== token);
    room.offlineAt.delete(token);
  };
  const leave = (socket: Socket, token: string) => {
    const room = findByToken(token);
    if (!room) { socket.emit("left"); return; }
    if (room.sockets.get(token) !== socket.id) { socket.emit("left"); return; }
    handOffHost(room, token);
    dropPlayer(room, token);
    room.sockets.delete(token);
    room.rosterSent.delete(socket.id);
    socket.leave(room.code);
    socket.emit("left");
    const humans = room.players.filter((player) => !player.isBot);
    if (humans.length === 0) rooms.delete(room.code);
    else publishRoom(room);
    publishRooms();
  };
  namespace.on("connection", (socket) => {
    const token = clean(socket.handshake.auth.token, 100);
    if (!token) { socket.emit("errorMessage", "Identificação inválida. Atualize a página."); socket.disconnect(); return; }
    socket.emit("rooms", list());
    const existing = findByToken(token);
    if (existing) {
      const previousSocket = existing.sockets.get(token);
      if (previousSocket) existing.rosterSent.delete(previousSocket);
      existing.sockets.set(token, socket.id);
      const player = existing.players.find((item) => item.token === token)!;
      player.connected = true;
      // Sessão nova: as sequências de entrada, tiro e troca de arma recomeçam dos dois lados.
      const actor = existing.world?.actors.get(player.id);
      if (actor) resetFpsActorInput(actor);
      existing.offlineAt.delete(token);
      socket.join(existing.code);
      publishRoom(existing);
    }
    const safe = (fn: () => void) => { try { fn(); } catch (error) { socket.emit("errorMessage", error instanceof Error ? error.message : "Não foi possível concluir a ação."); } };
    const currentRoom = () => { const room = findByToken(token); return room?.sockets.get(token) === socket.id ? room : undefined; };
    socket.on("create", (value: { name?: string; config?: Partial<FpsRoomConfig> }) => safe(() => {
      if (findByToken(token)) throw new Error("Saia da sala atual antes de criar outra.");
      if (rooms.size >= maxRooms) throw new Error("O limite de salas FPS foi atingido.");
      const name = clean(value?.name, 22);
      if (!name) throw new Error("Digite seu apelido.");
      const duration = Number(value?.config?.durationMinutes);
      const maxPlayers = Math.floor(Number(value?.config?.maxPlayers));
      const normalizedMaxPlayers = Number.isFinite(maxPlayers) ? Math.max(2, Math.min(10, maxPlayers)) : 10;
      const killLimit = Number(value?.config?.killLimit);
      const botCount = Math.floor(Number(value?.config?.botCount));
      const botDifficulty = value?.config?.botDifficulty;
      const config: FpsRoomConfig = { durationMinutes: [3, 5, 10, 15].includes(duration) ? duration as FpsRoomConfig["durationMinutes"] : 5,
        killLimit: [0, 10, 20, 30, 40].includes(killLimit) ? killLimit as FpsRoomConfig["killLimit"] : 0,
        botCount: Number.isFinite(botCount) ? Math.max(0, Math.min(normalizedMaxPlayers - 1, botCount)) : 0,
        botDifficulty: ["facil", "medio", "dificil"].includes(String(botDifficulty)) ? botDifficulty as FpsRoomConfig["botDifficulty"] : "medio",
        maxPlayers: normalizedMaxPlayers, mapId: validMap(value?.config?.mapId) ? value!.config!.mapId! : "duna" };
      let code: string; do { code = randomBytes(4).toString("hex").slice(0, 5).toUpperCase(); } while (rooms.has(code));
      const room: FpsRoom = { code, hostToken: token, phase: "lobby", config, players: [{ id: randomBytes(6).toString("hex"), token, name, ready: true, connected: true, color: colors[0], team: "ct" }],
        sockets: new Map([[token, socket.id]]), offlineAt: new Map(), rosterSent: new Map(), feedVersion: 0 };
      rooms.set(code, room); socket.join(code); publishRoom(room);
    }));
    socket.on("join", (value: { code?: string; name?: string }) => safe(() => {
      if (findByToken(token)) throw new Error("Saia da sala atual antes de entrar em outra.");
      const room = rooms.get(clean(value?.code, 5).toUpperCase());
      if (!room || room.phase !== "lobby") throw new Error("Sala FPS não encontrada ou já iniciada.");
      if (room.players.length >= room.config.maxPlayers) throw new Error("Esta sala está cheia.");
      const name = clean(value?.name, 22);
      if (!name) throw new Error("Digite seu apelido.");
      room.players.push({ id: randomBytes(6).toString("hex"), token, name, ready: false, connected: true, color: colors[room.players.length % colors.length], team: smallerTeam(room.players) });
      room.sockets.set(token, socket.id); socket.join(room.code); publishRoom(room);
    }));
    // Ajuste da sala já criada: sem isto, o anfitrião teria de sair e criar outra só para pôr bots.
    socket.on("config", (value: Partial<FpsRoomConfig>) => safe(() => {
      const room = currentRoom();
      if (!room || room.hostToken !== token || room.phase !== "lobby") throw new Error("Apenas o anfitrião ajusta a sala no lobby.");
      const botCount = Math.floor(Number(value?.botCount));
      if (Number.isFinite(botCount)) room.config.botCount = Math.max(0, Math.min(room.config.maxPlayers - 1, botCount));
      if (["facil", "medio", "dificil"].includes(String(value?.botDifficulty))) room.config.botDifficulty = value!.botDifficulty!;
      const killLimit = Number(value?.killLimit);
      if ([0, 10, 20, 30, 40].includes(killLimit)) room.config.killLimit = killLimit as FpsRoomConfig["killLimit"];
      const duration = Number(value?.durationMinutes);
      if ([3, 5, 10, 15].includes(duration)) room.config.durationMinutes = duration as FpsRoomConfig["durationMinutes"];
      if (validMap(value?.mapId)) room.config.mapId = value.mapId;
      publishRoom(room);
    }));
    // Troca de time no lobby (CT azul / TR laranja).
    socket.on("team", (team: unknown) => safe(() => {
      const room = currentRoom(); if (!room || room.phase !== "lobby") return;
      if (team !== "ct" && team !== "tr") return;
      const player = room.players.find((item) => item.token === token)!; player.team = team; publishRoom(room);
    }));
    socket.on("ready", (ready: boolean) => safe(() => {
      const room = currentRoom(); if (!room || room.phase !== "lobby") return;
      const player = room.players.find((item) => item.token === token)!; player.ready = !!ready; publishRoom(room);
    }));
    socket.on("start", () => safe(() => {
      const room = currentRoom(); if (!room || room.hostToken !== token || room.phase !== "lobby") throw new Error("Apenas o anfitrião pode iniciar.");
      // Quem caiu no lobby não segura a partida: fica de fora quando ela começa.
      if (!room.players.every((player) => player.isBot || !player.connected || player.ready)) throw new Error("Aguarde todos ficarem prontos.");
      const connectedHumans = room.players.filter((player) => !player.isBot && player.connected).length;
      const botSlots = Math.min(room.config.botCount, room.config.maxPlayers - connectedHumans);
      if (connectedHumans + botSlots < 2) throw new Error("Adicione pelo menos um amigo ou um bot para iniciar.");
      for (const player of room.players.filter((item) => !item.isBot && !item.connected)) dropPlayer(room, player.token);
      beginMatch(room);
    }));
    socket.on("input", (packet: unknown) => {
      try {
        const room = currentRoom();
        if (!room?.world || room.phase !== "playing") return;
        const player = room.players.find((item) => item.token === token);
        const actor = player && room.world.actors.get(player.id);
        if (actor) queueFpsInput(actor, packet);
      } catch { /* pacote malformado: ignorado */ }
    });
    socket.on("combat", (value: unknown) => safe(() => {
      if (!value || typeof value !== "object" || !COMBAT_TYPES.has(String((value as { type?: unknown }).type))) return;
      const action = value as FpsCombatAction;
      const room = currentRoom();
      if (!room?.world) return;
      const player = room.players.find((item) => item.token === token);
      const actor = player && room.world.actors.get(player.id);
      if (!player || !actor) return;
      // Na contagem regressiva ninguém viveu ainda: o equipamento escolhido vale já.
      if (room.phase === "countdown") { if (action.type === "loadout") applyFpsLoadout(actor, normalizeLoadout(action)); return; }
      if (room.phase !== "playing") return;
      combatAction(room.world, room.players, player.id, action, fpsNow());
    }));
    // A cena do cliente (re)montou: sequências do zero e roster completo no próximo snapshot.
    socket.on("resync", () => safe(() => {
      const room = currentRoom(); if (!room) return;
      room.rosterSent.delete(socket.id);
      const player = room.players.find((item) => item.token === token);
      const actor = player && room.world?.actors.get(player.id);
      if (actor) resetFpsActorInput(actor);
    }));
    socket.on("latency", (ack?: (at: number) => void) => { if (typeof ack === "function") ack(fpsNow()); });
    socket.on("returnLobby", () => safe(() => {
      const room = currentRoom(); if (!room || room.hostToken !== token) throw new Error("Apenas o anfitrião pode voltar ao lobby.");
      room.players = room.players.filter((player) => !player.isBot); room.phase = "lobby"; room.world = undefined; room.match = undefined; room.botBrains = undefined;
      room.players.forEach((player) => { player.ready = player.token === room.hostToken; }); publishRoom(room);
    }));
    socket.on("rematch", () => safe(() => {
      const room = currentRoom(); if (!room || room.hostToken !== token || room.phase !== "finished") throw new Error("Apenas o anfitrião pode iniciar a revanche.");
      beginMatch(room);
    }));
    socket.on("chat", (value: unknown) => safe(() => {
      const room = currentRoom(); if (!room) return;
      const player = room.players.find((item) => item.token === token); if (!player) return;
      const text = clean(value, 120); if (!text) return;
      namespace.to(room.code).emit("chat", { id: randomBytes(6).toString("hex"), name: player.name, text, at: Date.now() });
    }));
    socket.on("leave", (ack?: () => void) => safe(() => { leave(socket, token); if (typeof ack === "function") ack(); }));
    socket.on("disconnect", () => {
      const room = findByToken(token); if (!room || room.sockets.get(token) !== socket.id) return;
      room.sockets.delete(token); room.rosterSent.delete(socket.id);
      const player = room.players.find((item) => item.token === token)!; player.connected = false;
      const actor = room.world?.actors.get(player.id); if (actor) actor.queue.length = 0;
      room.offlineAt.set(token, Date.now());
      handOffHost(room, token);
      publishRoom(room);
    });
  });

  function tickRoom(room: FpsRoom, at: number) {
    if (room.phase === "countdown" && room.match?.countdownEndsAt && at >= room.match.countdownEndsAt) {
      room.phase = "playing"; room.match = { ...room.match, endsAt: at + room.config.durationMinutes * 60_000 }; delete room.match.countdownEndsAt; publishRoom(room);
    }
    if (room.phase === "playing" && room.match?.endsAt && at >= room.match.endsAt) { finishMatch(room); return; }
    const world = room.world;
    if (room.phase !== "playing" || !world) return;
    if (room.botBrains) advanceFpsBots(world, room.players, room.botBrains, room.config.botDifficulty, at);
    advanceFpsWorld(world, room.players, at);

    // Abates (de humanos ou bots) já foram contados no mundo: aqui só se publica e se confere o limite.
    if (world.feedVersion !== room.feedVersion && room.match) {
      room.feedVersion = world.feedVersion;
      room.match.feed = world.feed;
      room.match.teamScore = fpsTeamScore(world);
      // Limite de abates vale para o time: o primeiro a somar o limite vence.
      if (room.config.killLimit && Math.max(room.match.teamScore.ct, room.match.teamScore.tr) >= room.config.killLimit) { finishMatch(room); return; }
      publishRoom(room);
    }

    // Um snapshot por tick (60 Hz). O que é igual para todos é montado uma vez só.
    const players = fpsSnapshotPlayers(world, room.players);
    const events = takeFpsEvents(world);
    const roster = fpsRoster(world, room.players);
    const rosterKey = JSON.stringify(roster);
    for (const [token, socketId] of room.sockets) {
      const player = room.players.find((item) => item.token === token);
      if (!player) continue;
      const sendRoster = room.rosterSent.get(socketId) !== rosterKey;
      if (sendRoster) room.rosterSent.set(socketId, rosterKey);
      const snapshot = fpsSnapshot(world, room.players, player.id, at, { players, roster: sendRoster ? roster : null, events });
      if (snapshot) namespace.to(socketId).emit("snapshot", snapshot);
    }
  }

  /**
   * Laço de ticks a 60 Hz com correção de deriva: cada tick tem um horário ideal
   * (`nextTickAt`, em performance.now()), e o atraso de um acorda o próximo mais cedo. O
   * setTimeout dorme até perto do horário e o setImmediate cobre o último milissegundo, que é
   * onde a resolução do temporizador do sistema costuma errar. O `at` de cada tick é o horário
   * ideal no relógio do servidor: os snapshots saem igualmente espaçados para a interpolação.
   */
  let nextTickAt = performance.now();
  const loop = () => {
    const now = performance.now();
    if (!rooms.size) { nextTickAt = now + FPS_TICK_MS; setTimeout(loop, 50).unref(); return; }
    // Travou de verdade (GC longo, máquina suspensa): não tenta recuperar segundos de ticks.
    if (now - nextTickAt > 250) nextTickAt = now;
    let steps = 0;
    while (now >= nextTickAt && steps < 4) {
      const at = fpsClockAt(nextTickAt);
      for (const room of rooms.values()) {
        try { tickRoom(room, at); } catch (error) { console.error("[fps] tick falhou", error); }
      }
      nextTickAt += FPS_TICK_MS; steps++;
    }
    const wait = nextTickAt - performance.now();
    if (wait > 3) setTimeout(loop, wait - 2).unref();
    // Sem unref: um setImmediate "unref" não impede o libuv de bloquear no poll de E/S, e o
    // laço só rodava quando chegava um pacote (com um só cliente parado, ~1 tick por segundo).
    else setImmediate(loop);
  };
  setTimeout(loop, 0).unref();

  setInterval(() => {
    let changed = false;
    const at = Date.now();
    for (const room of rooms.values()) {
      let roomChanged = false;
      for (const [token, since] of room.offlineAt) {
        // No lobby quem caiu sai em 15 s; na partida espera 60 s pela reconexão.
        if (at - since <= (room.phase === "lobby" ? 15_000 : 60_000)) continue;
        handOffHost(room, token);
        dropPlayer(room, token);
        roomChanged = changed = true;
      }
      if (!roomChanged) continue;
      const humans = room.players.filter((player) => !player.isBot);
      if (!humans.length) rooms.delete(room.code);
      else { if (!humans.some((player) => player.token === room.hostToken)) room.hostToken = humans[0].token; publishRoom(room); }
    }
    if (changed) publishRooms();
  }, 5_000).unref();

  function beginMatch(room: FpsRoom) {
    room.players = room.players.filter((player) => !player.isBot);
    const botCount = Math.min(room.config.botCount, room.config.maxPlayers - room.players.length);
    // Bots completam o time mais vazio, um a um, para os lados ficarem equilibrados.
    for (let index = 0; index < botCount; index++) room.players.push({ id: randomBytes(6).toString("hex"), token: `bot:${randomBytes(18).toString("hex")}`, name: `Bot ${index + 1}`, ready: true, connected: true, color: colors[(room.players.length) % colors.length], team: smallerTeam(room.players), isBot: true });
    const map = fpsMap(room.config.mapId);
    room.world = createFpsWorld(room.players, map);
    room.botBrains = createFpsBotBrains(room.players, map);
    room.feedVersion = 0;
    room.rosterSent.clear();
    const loadout = botLoadout(room.config.botDifficulty);
    for (const player of room.players) if (player.isBot) applyFpsLoadout(room.world.actors.get(player.id)!, loadout);
    room.phase = "countdown";
    room.match = { countdownEndsAt: fpsNow() + 5000, feed: [], teamScore: { ct: 0, tr: 0 } };
    publishRoom(room);
  }
  function finishMatch(room: FpsRoom) {
    if (!room.world || room.phase === "finished") return;
    const result = buildFpsMatchResult(room.players, room.world);
    room.match = { feed: room.match?.feed ?? [], teamScore: result.teamScore, result };
    room.phase = "finished";
    publishRoom(room);
  }
}
