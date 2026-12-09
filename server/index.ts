import express from "express";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { randomBytes } from "node:crypto";
import { botStep } from "../games/truco/server/bot.js";
import { choosePokerBotAction } from "../games/poker/engine/poker-bot.js";
import { ClientAction, RoomSummary, View } from "../shared/protocol.js";
import {
  Config,
  Game,
  Player,
  createGame,
  decideSpecial,
  playCard,
  requestBet,
  respondBet,
  startHand,
  teamOf,
} from "../games/truco/engine/game.js";
import type { Team } from "../games/truco/engine/game.js";
import { actPoker, bestPokerHand, createPokerGame, PokerGame, startPokerHand, startPokerTournament } from "../games/poker/engine/poker.js";
import type { PokerAction } from "../shared/protocol.js";
import { actBlackjack, blackjackOptions, createBlackjackGame, startBlackjackRound, type BlackjackGame } from "../games/blackjack/engine/blackjack.js";
import { chooseBlackjackBotAction } from "../games/blackjack/engine/blackjack-bot.js";
import type { BlackjackAction } from "../shared/protocol.js";
import { actCacheta, createCachetaGame, winningGroups, type CachetaGame } from "../games/cacheta/engine/cacheta.js";
import { chooseCachetaBotAction } from "../games/cacheta/engine/cacheta-bot.js";
import type { CachetaAction } from "../shared/protocol.js";
import { setupFps } from "../games/fps/server/fps.js";

type Room = {
  code: string;
  game: Game;
  poker?: PokerGame;
  blackjack?: BlackjackGame;
  cacheta?: CachetaGame;
  blackjackDeadline?: number;
  hostToken: string;
  messages: View["messages"];
  sockets: Map<string, string>;
  nextAt?: number;
  pauseUntil?: number;
  pokerTurnStartedAt?: number;
  cachetaBotAt?: number;
};
const rooms = new Map<string, Room>();
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });
setupFps(io);
const port = Number(process.env.PORT || 3001);
const now = () => Date.now();
const code = () => randomBytes(4).toString("hex").slice(0, 5).toUpperCase();
const clean = (value: unknown, max: number) =>
  String(value ?? "")
    .trim()
    .slice(0, max)
    .replace(/[<>]/g, "");
const pokerHandLabel = (hole: import("../games/poker/engine/poker.js").PokerCard[], board: import("../games/poker/engine/poker.js").PokerCard[]) => {
  if (board.length !== 5) return null;
  const score = bestPokerHand([...hole, ...board]);
  return score[0] === 8 && score[1] === 14 ? "Royal flush" : (["Carta alta", "Par", "Dois pares", "Trinca", "SequÃªncia", "Flush", "Full house", "Quadra", "Straight flush"] as const)[score[0]];
};
const summary = (): RoomSummary[] =>
  [...rooms.values()]
    .filter((r) => r.game.phase === "lobby")
    .map((r) => ({
      code: r.code,
      variant: r.game.config.variant,
      gameType: r.game.config.gameType ?? "truco",
      seats: r.game.config.seats,
      occupied: r.game.players.filter(Boolean).length,
      playing: false,
    }));

function view(room: Room, token: string): View {
  const g = room.game;
  const mySeat = g.players.findIndex((p) => p?.token === token);
  const seat = mySeat < 0 ? null : mySeat;
  const specialVisible =
    g.phase === "special" ||
    (g.specialTeam !== undefined && g.phase === "playing");
  const hand =
    seat === null ? [] : g.hands[seat].map((card) => (g.iron ? null : card));
  const partnerHands =
    seat === null ||
    !specialVisible ||
    !g.config.rules.partnerHand ||
    teamOf(seat) !== g.specialTeam
      ? []
      : g.hands.flatMap((cards, i) =>
          i !== seat && teamOf(i) === teamOf(seat) ? [{ seat: i, cards }] : [],
        );
  const poker = room.poker;
  const blackjack = room.blackjack;
  const cacheta = room.cacheta;
  const pokerSeat = seat ?? -1;
  return {
    gameType: g.config.gameType ?? "truco",
    code: room.code,
    host: token === room.hostToken,
    mySeat: seat,
    config: g.config,
    players: g.players.map((p) =>
      p
        ? { name: p.name, seat: p.seat, bot: p.bot, connected: p.connected }
        : null,
    ),
    phase: g.phase,
    scores: g.scores,
    handNumber: g.handNumber,
    leader: g.leader,
    turn: g.turn,
    hand,
    partnerHands,
    vira: g.vira,
    tricks: g.tricks.map((t) => ({
      ...t,
      plays: t.plays.map((p) => ({
        seat: p.seat,
        card: p.covered ? null : p.card,
        covered: p.covered,
      })),
    })),
    current: g.current.map((p) => ({
      seat: p.seat,
      card: p.covered ? null : p.card,
      covered: p.covered,
    })),
    stake: g.stake,
    bet: g.bet,
    announcement: g.announcement,
    lastRaiseTeam: g.lastRaiseTeam,
    specialTeam: g.specialTeam,
    iron: g.iron,
    log: cacheta?.log ?? blackjack?.log ?? (poker ? poker.log.map((line) => line.replace(/\d+/g, (value) => Number(value).toLocaleString("pt-BR"))) : g.log),
    winner: g.winner,
    deadline: g.deadline,
    messages: room.messages,
    ...(poker ? {
      poker: {
        phase: poker.phase,
        hole: pokerSeat >= 0 ? poker.seats[pokerSeat].hole : [],
        board: poker.board,
        seats: poker.seats.map((s) => ({
          chips: s.chips, folded: s.folded, allIn: s.allIn, inHand: s.hole.length > 0, streetBet: s.streetBet,
          revealed: poker.showdownReached && !s.folded ? s.hole : [],
        })),
        button: poker.button, smallBlind: poker.smallBlind, bigBlind: poker.bigBlind,
        level: poker.level + 1,
        levelEndsAt: poker.startedAt + (poker.level + 1) * poker.settings.levelMinutes * 60_000,
        handNumber: poker.handNumber, turn: poker.turn, pot: poker.pot,
        currentBet: poker.currentBet,
        minRaiseTo: poker.currentBet === 0 ? poker.bigBlind : poker.currentBet + poker.lastFullRaise,
        canRaise: pokerSeat >= 0 && (poker.seats[pokerSeat].actedAtBet === undefined || poker.currentBet - poker.seats[pokerSeat].actedAtBet >= poker.lastFullRaise),
        results: poker.results, winner: poker.winner,
        turnStartedAt: room.pokerTurnStartedAt ?? now(),
        actionId: poker.actionId,
        lastAction: poker.lastAction,
        lastActionSeat: poker.lastActionSeat,
        lastActionKind: poker.lastActionKind,
        handLabels: poker.seats.map((s) => poker.showdownReached && !s.folded && s.hole.length === 2
          ? pokerHandLabel(s.hole, poker.board) : null),
      },
    } : {}),
    ...(blackjack ? { blackjack: {
      phase: blackjack.phase, handNumber: blackjack.handNumber,
      dealer: blackjack.dealer.map((card, index) => index === 1 && blackjack.phase !== "settled" ? null : card),
      seats: blackjack.seats.map((s) => ({ chips: s.chips, insurance: s.insurance, responded: s.responded,
        hands: s.hands.map((h) => ({ cards: h.cards, bet: h.bet, status: h.status, result: h.result, returned: h.returned })) })),
      turn: blackjack.turn, handIndex: blackjack.handIndex, deadline: room.blackjackDeadline ?? 0,
      actionId: blackjack.actionId, lastEvent: blackjack.lastEvent,
      options: seat === null ? { hit: false, stand: false, double: false, split: false, surrender: false } : blackjackOptions(blackjack, seat),
    } } : {}),
    ...(cacheta ? { cacheta: {
      hand: seat === null ? [] : cacheta.hands[seat], vira: cacheta.vira,
      discard: cacheta.discard.at(-1), stockCount: cacheta.stock.length, discardCount: cacheta.discard.length,
      handCounts: cacheta.hands.map((cards) => cards.length), turn: cacheta.turn,
      drawn: cacheta.drawn, winner: cacheta.winner,
      winningGroups: cacheta.winningGroups,
      knockableDiscardIds: seat === null || !cacheta.drawn ? [] : cacheta.hands[seat].flatMap((card) =>
        winningGroups(cacheta.hands[seat].filter((other) => other.id !== card.id), cacheta.vira) ? [card.id] : []),
      actionId: cacheta.actionId, lastEvent: cacheta.lastEvent,
    } } : {}),
  };
}
function broadcast(room: Room): void {
  for (const [token, socketId] of room.sockets)
    io.to(socketId).emit("state", view(room, token));
  io.emit("rooms", summary());
}
function findRoom(token: string): Room | undefined {
  return [...rooms.values()].find(
    (r) =>
      r.game.players.some((p) => p?.token === token) || r.sockets.has(token),
  );
}
function member(room: Room, token: string): number {
  const seat = room.game.players.findIndex((p) => p?.token === token && !p.bot);
  if (seat < 0) throw new Error("Entre em um assento para jogar");
  return seat;
}
function setDeadline(room: Room) {
  const g = room.game;
  if (g.config.gameType === "poker" || g.config.gameType === "blackjack" || g.config.gameType === "cacheta") { g.deadline = undefined; return; }
  g.deadline =
    g.config.turnSeconds &&
    (g.phase === "playing" || g.phase === "bet" || g.phase === "special")
      ? now() + g.config.turnSeconds * 1000
      : undefined;
}
function action(room: Room, seat: number, value: ClientAction) {
  const g = room.game;
  switch (value.type) {
    case "play": {
      const card = g.iron
        ? g.hands[seat][Number(value.cardId)]
        : g.hands[seat].find((c) => c.id === value.cardId);
      playCard(g, seat, card?.id ?? "", !!value.covered);
      break;
    }
    case "bet":
      requestBet(g, seat);
      break;
    case "answer":
      respondBet(g, seat, value.choice);
      break;
    case "special":
      decideSpecial(g, seat, value.play);
      break;
    case "next":
      if (g.phase !== "handOver") throw new Error("MÃ£o ainda em andamento");
      startHand(g);
      break;
    default:
      throw new Error("AÃ§Ã£o desconhecida");
  }
  if (g.phase === "handOver") room.nextAt = now() + 3500;
  setDeadline(room);
  broadcast(room);
}
io.on("connection", (socket) => {
  let token = clean(socket.handshake.auth.token, 100);
  if (!token) {
    token = randomBytes(20).toString("hex");
    socket.emit("token", token);
  }
  socket.emit("rooms", summary());
  const existing = findRoom(token);
  if (existing) {
    existing.sockets.set(token, socket.id);
    const p = existing.game.players.find((p) => p?.token === token);
    if (p) {
      p.connected = true;
      p.bot = false;
    }
    if (!existing.game.players.some((p) => p && !p.connected && !p.bot)) {
      existing.pauseUntil = undefined;
      setDeadline(existing);
    }
    broadcast(existing);
  }
  const safe = (handler: () => void) => {
    try {
      handler();
    } catch (error) {
      socket.emit(
        "errorMessage",
        error instanceof Error ? error.message : "Erro inesperado",
      );
    }
  };
  socket.on("create", (raw: { name: string; config: Config }) =>
    safe(() => {
      if (findRoom(token))
        throw new Error("Saia da sala atual antes de criar outra");
      const name = clean(raw?.name, 22);
      if (!name) throw new Error("Digite um apelido");
      const c = raw?.config;
      if (
        !c ||
        !["paulista", "mineiro"].includes(c.variant) ||
        ![undefined, "truco", "poker", "blackjack", "cacheta"].includes(c.gameType) ||
        !(c.gameType === "blackjack"
          ? Number.isInteger(c.seats) && c.seats >= 1 && c.seats <= 7
          : c.gameType === "cacheta"
          ? Number.isInteger(c.seats) && c.seats >= 2 && c.seats <= 5
          : c.gameType === "poker"
          ? Number.isInteger(c.seats) && c.seats >= 2 && c.seats <= 9
          : [2, 4, 6].includes(c.seats)) ||
        ![0, 30, 60].includes(c.turnSeconds)
      )
        throw new Error("ConfiguraÃ§Ã£o invÃ¡lida");
      if (c.gameType === "poker") {
        const poker = c.poker;
        if (!poker || !Number.isInteger(Number(poker.startingStack)) || Number(poker.startingStack) < 100 || Number(poker.startingStack) > 1_000_000 || !Number.isInteger(Number(poker.smallBlind)) || Number(poker.smallBlind) < 1 || !Number.isInteger(Number(poker.bigBlind)) || Number(poker.bigBlind) <= Number(poker.smallBlind) || Number(poker.bigBlind) > Number(poker.startingStack) || !Number.isInteger(Number(poker.levelMinutes)) || Number(poker.levelMinutes) < 1 || Number(poker.levelMinutes) > 120)
          throw new Error("ConfiguraÃ§Ã£o do torneio invÃ¡lida");
      }
      if (c.gameType === "blackjack") {
        const b = c.blackjack;
        if (!b || ![b.startingStack, b.minBet, b.maxBet].every((n) => Number.isSafeInteger(Number(n)) && Number(n) > 0) || b.minBet > b.maxBet || b.maxBet > b.startingStack || b.startingStack > 1_000_000) throw new Error("Limites de blackjack invÃ¡lidos");
      }
      const config: Config = {
        gameType: c.gameType ?? "truco",
        variant: c.variant,
        seats: c.seats,
        target: Number(c.target),
        turnSeconds: c.turnSeconds,
        rules: {
          covered: !!c.rules?.covered,
          iron: !!c.rules?.iron,
          allTie: c.rules?.allTie === "leader" ? "leader" : "none",
          response: c.rules?.response === "turn" ? "turn" : "team",
          blockChat: !!c.rules?.blockChat,
          partnerHand: !!c.rules?.partnerHand,
          training: !!c.rules?.training,
          maoEspecialNoPontoN:
            c.variant === "mineiro"
              ? Number(c.rules?.maoEspecialNoPontoN) || 10
              : 11,
        },
        poker: c.gameType === "poker" ? {
          startingStack: Number(c.poker?.startingStack),
          smallBlind: Number(c.poker?.smallBlind),
          bigBlind: Number(c.poker?.bigBlind),
          levelMinutes: Number(c.poker?.levelMinutes),
        } : undefined,
        blackjack: c.gameType === "blackjack" ? { startingStack: Number(c.blackjack?.startingStack), minBet: Number(c.blackjack?.minBet), maxBet: Number(c.blackjack?.maxBet) } : undefined,
      };
      if (
        c.variant === "mineiro" &&
        (!Number.isInteger(config.rules.maoEspecialNoPontoN) ||
          config.rules.maoEspecialNoPontoN < 1 ||
          config.rules.maoEspecialNoPontoN >= config.target)
      )
        throw new Error("Ponto da mÃ£o especial invÃ¡lido");
      const game = createGame(config);
      let roomCode = code();
      while (rooms.has(roomCode)) roomCode = code();
      game.players[0] = { token, name, seat: 0, bot: false, connected: true };
      const room: Room = {
        code: roomCode,
        game,
        hostToken: token,
        messages: [],
        sockets: new Map([[token, socket.id]]),
      };
      rooms.set(roomCode, room);
      broadcast(room);
    }),
  );
  socket.on("join", (raw: { code: string; name: string }) =>
    safe(() => {
      const room = rooms.get(clean(raw?.code, 5).toUpperCase());
      if (!room) throw new Error("Sala nÃ£o encontrada");
      const previous = findRoom(token);
      if (previous && previous !== room)
        throw new Error("Saia da sala atual antes de entrar em outra");
      const name = clean(raw?.name, 22);
      if (!name) throw new Error("Digite um apelido");
      room.sockets.set(token, socket.id);
      const p = room.game.players.find((p) => p?.token === token);
      if (p) {
        p.connected = true;
        p.bot = false;
      } else if (room.game.phase === "lobby") {
        const seat = room.game.players.findIndex((p) => !p);
        if (seat < 0) throw new Error("Sala lotada");
        room.game.players[seat] = {
          token,
          name,
          seat,
          bot: false,
          connected: true,
        };
      } else throw new Error("Partida jÃ¡ comeÃ§ou");
      if (
        !room.game.players.find((p) => p?.token === room.hostToken)?.connected
      )
        room.hostToken = token;
      if (!room.game.players.some((p) => p && !p.connected && !p.bot)) {
        room.pauseUntil = undefined;
        setDeadline(room);
      }
      broadcast(room);
    }),
  );
  socket.on("seat", (target: number) =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.game.phase !== "lobby")
        throw new Error("Lobby indisponÃ­vel");
      const from = member(room, token);
      if (
        !Number.isInteger(target) ||
        target < 0 ||
        target >= room.game.config.seats
      )
        throw new Error("Assento invÃ¡lido");
      if (target === from) return;
      const player = room.game.players[from]!;
      const other = room.game.players[target];
      if (other && !other.bot) throw new Error("Assento ocupado");
      room.game.players[from] = other ? { ...other, seat: from } : null;
      room.game.players[target] = { ...player, seat: target };
      broadcast(room);
    }),
  );
  socket.on("team", (target: Team) =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.game.phase !== "lobby" || room.game.config.gameType !== "truco")
        throw new Error("SÃ³ Ã© possÃ­vel escolher o time no lobby");
      if (target !== 0 && target !== 1) throw new Error("Time invÃ¡lido");
      const from = member(room, token);
      if (teamOf(from) === target) return;
      const to = room.game.players.findIndex(
        (player, seat) => !player && teamOf(seat) === target,
      );
      if (to < 0)
        throw new Error(
          `O Time ${target === 0 ? "Azul" : "Vermelho"} estÃ¡ cheio`,
        );
      const player = room.game.players[from]!;
      room.game.players[from] = null;
      room.game.players[to] = { ...player, seat: to };
      broadcast(room);
    }),
  );
  socket.on("bot", (target: number) =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.hostToken !== token || room.game.phase !== "lobby")
        throw new Error("Apenas o anfitriÃ£o no lobby");
      if (
        !Number.isInteger(target) ||
        target < 0 ||
        target >= room.game.config.seats
      )
        throw new Error("Assento invÃ¡lido");
      const p = room.game.players[target];
      if (p && !p.bot) throw new Error("Assento ocupado");
      room.game.players[target] = p
        ? null
        : {
            token: `bot-${target}`,
            name: `Bot ${target + 1}`,
            seat: target,
            bot: true,
            connected: true,
          };
      broadcast(room);
    }),
  );
  socket.on("kick", (target: number) =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.hostToken !== token || room.game.phase !== "lobby")
        throw new Error("Apenas o anfitriÃ£o no lobby");
      if (target === room.game.players.findIndex((p) => p?.token === token))
        throw new Error("NÃ£o pode expulsar a si mesmo");
      const p = room.game.players[target];
      if (!p) return;
      room.game.players[target] = null;
      room.sockets.delete(p.token);
      broadcast(room);
    }),
  );
  socket.on("swap", (target: { from: number; to: number }) =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.hostToken !== token || room.game.phase !== "lobby")
        throw new Error("Apenas o anfitriÃ£o no lobby");
      const { from, to } = target ?? {};
      if (
        ![from, to].every(
          (n) => Number.isInteger(n) && n >= 0 && n < room.game.config.seats,
        )
      )
        throw new Error("Assento invÃ¡lido");
      if (from === to) return;
      const a = room.game.players[from],
        b = room.game.players[to];
      room.game.players[from] = b ? { ...b, seat: from } : null;
      room.game.players[to] = a ? { ...a, seat: to } : null;
      broadcast(room);
    }),
  );
  socket.on("start", () =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.hostToken !== token)
        throw new Error("Apenas o anfitriÃ£o inicia");
      if (room.game.config.gameType === "poker") {
        if (room.game.phase !== "lobby" || room.poker) throw new Error("O torneio jÃ¡ foi iniciado");
        if (!room.game.config.poker) throw new Error("ConfiguraÃ§Ã£o de pÃ´quer ausente");
        room.poker = createPokerGame(room.game.players, room.game.config.poker);
        startPokerTournament(room.poker, now());
        room.pokerTurnStartedAt = now();
        room.game.phase = room.poker.phase === "preflop" ? "playing" : room.poker.phase;
        room.game.turn = room.poker.turn;
      } else if (room.game.config.gameType === "blackjack") {
        if (room.game.phase !== "lobby" || !room.game.config.blackjack) throw new Error("Mesa indisponÃ­vel");
        room.blackjack = createBlackjackGame(room.game.players, room.game.config.blackjack);
        room.blackjackDeadline = now() + 60_000; room.game.phase = "playing";
      } else if (room.game.config.gameType === "cacheta") {
        if (room.game.phase !== "lobby") throw new Error("Mesa indisponÃ­vel");
        room.cacheta = createCachetaGame(room.game.players);
        room.cachetaBotAt = now() + 900;
        room.game.phase = "playing";
        room.game.turn = room.cacheta.turn;
        room.game.handNumber++;
      } else {
        const teams: [Player[], Player[]] = [[], []];
        room.game.players.forEach((player, index) => { if (player) teams[teamOf(index)].push(player); });
        if (!teams[0].length || !teams[1].length) throw new Error("O truco precisa de jogadores nos dois times");
        const compact: Player[] = [];
        for (let index = 0; index < Math.max(teams[0].length, teams[1].length); index++) {
          if (teams[0][index]) compact.push(teams[0][index]);
          if (teams[1][index]) compact.push(teams[1][index]);
        }
        room.game.config.seats = compact.length as Config["seats"];
        room.game.players = compact.map((player, seat) => ({ ...player, seat }));
        startHand(room.game);
      }
      setDeadline(room);
      broadcast(room);
    }),
  );
  socket.on("pokerAction", (value: PokerAction) => safe(() => {
    const room = findRoom(token);
    if (!room?.poker) throw new Error("Mesa de pÃ´quer nÃ£o encontrada");
    const seat = member(room, token);
    actPoker(room.poker, seat, value.type, value.type === "raise" ? value.amount : undefined);
    room.pokerTurnStartedAt = now();
    room.game.phase = room.poker.phase === "preflop" || room.poker.phase === "flop" || room.poker.phase === "turn" || room.poker.phase === "river" ? "playing" : room.poker.phase;
    room.game.turn = room.poker.turn;
    if (room.poker.phase === "handOver") room.nextAt = now() + 3500;
    setDeadline(room);
    broadcast(room);
  }));
  socket.on("blackjackAction", (value: BlackjackAction) => safe(() => {
    const room = findRoom(token); if (!room?.blackjack) throw new Error("Mesa de blackjack nÃ£o encontrada");
    const seat = member(room, token); const before = `${room.blackjack.handNumber}:${room.blackjack.phase}:${room.blackjack.turn}:${room.blackjack.handIndex}`;
    actBlackjack(room.blackjack, seat, value);
    if (`${room.blackjack.handNumber}:${room.blackjack.phase}:${room.blackjack.turn}:${room.blackjack.handIndex}` !== before) room.blackjackDeadline = now() + 60_000;
    if (room.blackjack.phase === "settled") room.nextAt = now() + 3500;
    broadcast(room);
  }));
  socket.on("cachetaAction", (value: CachetaAction) => safe(() => {
    const room = findRoom(token);
    if (!room?.cacheta) throw new Error("Mesa de Cacheta nÃ£o encontrada");
    actCacheta(room.cacheta, member(room, token), value);
    room.game.phase = room.cacheta.phase;
    room.game.turn = room.cacheta.turn;
    room.cachetaBotAt = now() + 900;
    broadcast(room);
  }));
  socket.on("action", (value: ClientAction) =>
    safe(() => {
      const room = findRoom(token);
      if (!room) throw new Error("Sala nÃ£o encontrada");
      if (room.game.config.gameType !== "truco") throw new Error("AÃ§Ã£o indisponÃ­vel neste jogo");
      action(room, member(room, token), value);
    }),
  );
  socket.on("chat", (raw: string) =>
    safe(() => {
      const room = findRoom(token);
      if (!room) return;
      const seat = member(room, token);
      const text = clean(raw, 160);
      if (!text) return;
      if (
        room.game.config.gameType !== "poker" && room.game.config.gameType !== "blackjack" && room.game.config.gameType !== "cacheta" &&
        room.game.config.rules.blockChat &&
        !["lobby", "handOver", "finished"].includes(room.game.phase)
      )
        throw new Error("Chat pausado durante a mÃ£o");
      room.messages.push({
        name: room.game.players[seat]!.name,
        text,
        at: now(),
      });
      room.messages = room.messages.slice(-40);
      broadcast(room);
    }),
  );
  socket.on("react", (raw: string) =>
    safe(() => {
      const room = findRoom(token);
      if (!room) return;
      const seat = member(room, token);
      const allowed = [
        "ðŸ‘",
        "ðŸ”¥",
        "ðŸ˜Ž",
        "Truco!",
        "Vamos que vamos!",
        "Corre!",
      ];
      if (!allowed.includes(raw)) throw new Error("ReaÃ§Ã£o invÃ¡lida");
      room.messages.push({
        name: room.game.players[seat]!.name,
        text: raw,
        at: now(),
        reaction: true,
      });
      room.messages = room.messages.slice(-40);
      broadcast(room);
    }),
  );
  socket.on("rematch", () =>
    safe(() => {
      const room = findRoom(token);
      if (!room || room.hostToken !== token || room.game.phase !== "finished")
        throw new Error("Revanche indisponÃ­vel");
      if (room.cacheta) {
        room.cacheta = createCachetaGame(room.game.players);
        room.game.phase = "playing";
        room.game.turn = room.cacheta.turn;
        room.game.handNumber++;
        room.cachetaBotAt = now() + 900;
        broadcast(room);
        return;
      }
      room.game.scores = [0, 0];
      room.game.phase = "handOver";
      room.game.handNumber = 0;
      startHand(room.game);
      setDeadline(room);
      broadcast(room);
    }),
  );
  socket.on("leave", () =>
    safe(() => {
      const room = findRoom(token);
      if (!room) return;
      const seat = room.game.players.findIndex((p) => p?.token === token);
      if (seat >= 0) {
        if (room.game.phase === "lobby") room.game.players[seat] = null;
        else {
          const departing = room.game.players[seat]!;
          room.game.players[seat] = {
            ...departing,
            token: `bot-${room.code}-${seat}-${randomBytes(8).toString("hex")}`,
            bot: true,
            connected: false,
          };
        }
      }
      room.sockets.delete(token);
      if (room.hostToken === token)
        room.hostToken =
          room.game.players.find((p) => p && !p.bot)?.token ?? "";
      if (!room.game.players.some((p) => p && !p.bot)) rooms.delete(room.code);
      else broadcast(room);
      socket.emit("left");
    }),
  );
  socket.on("disconnect", () => {
    const room = findRoom(token);
    if (!room) return;
    if (room.sockets.get(token) !== socket.id) return;
    room.sockets.delete(token);
    const p = room.game.players.find((p) => p?.token === token);
    if (p) {
      p.connected = false;
      if (room.game.phase !== "lobby") {
        room.pauseUntil = now() + 60000;
        room.game.deadline = undefined;
      }
    }
    if (room.game.phase === "lobby" && room.hostToken === token)
      room.hostToken =
        room.game.players.find((p) => p && p.connected && !p.bot)?.token ??
        token;
    broadcast(room);
  });
});

setInterval(() => {
  for (const room of rooms.values()) {
    const g = room.game;
    if (room.cacheta) {
      const cacheta = room.cacheta;
      const disconnected = g.players.filter((p) => p && !p.connected && !p.bot);
      if (disconnected.length && room.pauseUntil && now() >= room.pauseUntil) {
        disconnected.forEach((p) => { p!.bot = true; });
        room.pauseUntil = undefined;
        if (g.players.find((p) => p?.token === room.hostToken)?.bot)
          room.hostToken = g.players.find((p) => p && !p.bot)?.token ?? "";
      }
      if (cacheta.phase === "playing" && !disconnected.some((p) => !p?.bot) &&
          g.players[cacheta.turn]?.bot && now() >= (room.cachetaBotAt ?? 0)) {
        try {
          actCacheta(cacheta, cacheta.turn, chooseCachetaBotAction(cacheta, cacheta.turn));
          g.phase = cacheta.phase; g.turn = cacheta.turn;
          room.cachetaBotAt = now() + 900;
          broadcast(room);
        } catch (error) { console.error(error); }
      }
      continue;
    }
    if (room.blackjack) {
      const b = room.blackjack;
      try {
        if (b.phase === "settled" && room.nextAt && now() >= room.nextAt) { room.nextAt = undefined; startBlackjackRound(b); room.blackjackDeadline = now() + 60_000; broadcast(room); continue; }
        let changed = false;
        if (b.phase === "betting") {
          const beforeHand = b.handNumber;
          for (let i = 0; i < b.seats.length; i++) if (g.players[i]?.bot && !b.seats[i].responded) { actBlackjack(b, i, chooseBlackjackBotAction(b, i)); changed = true; break; }
          if (room.blackjackDeadline && now() >= room.blackjackDeadline) for (let i = 0; i < b.seats.length; i++) if (g.players[i] && !b.seats[i].responded) { actBlackjack(b, i, { type: "skip" }); changed = true; }
          if (b.handNumber !== beforeHand || b.phase !== "betting") room.blackjackDeadline = now() + 60_000;
        } else if (b.phase === "insurance" || b.phase === "acting") {
          if (b.turn >= 0 && (g.players[b.turn]?.bot || room.blackjackDeadline && now() >= room.blackjackDeadline)) {
            const action = g.players[b.turn]?.bot ? chooseBlackjackBotAction(b, b.turn) : b.phase === "insurance" ? { type: "insurance", take: false } as const : { type: "stand" } as const;
            actBlackjack(b, b.turn, action); changed = true; room.blackjackDeadline = now() + 60_000;
          }
        }
        if (b.phase === "settled" && !room.nextAt) room.nextAt = now() + 3500;
        if (changed) broadcast(room);
      } catch (error) { console.error(error); }
      continue;
    }
    if (room.poker) {
      const poker = room.poker;
      if (poker.phase === "handOver" && room.nextAt && now() >= room.nextAt) {
        room.nextAt = undefined;
        try {
          startPokerHand(poker, now());
          room.pokerTurnStartedAt = now();
          const phase: string = poker.phase;
          g.phase = phase === "finished" ? "finished" : "playing";
          g.turn = poker.turn;
          broadcast(room);
        } catch (error) { console.error(error); }
        continue;
      }
      const disconnected = g.players.filter((p) => p && !p.connected && !p.bot);
      if (disconnected.length) {
        if (room.pauseUntil && now() >= room.pauseUntil) {
          disconnected.forEach((p) => { p!.bot = true; });
          room.pauseUntil = undefined;
          if (g.players.find((p) => p?.token === room.hostToken)?.bot)
            room.hostToken = g.players.find((p) => p && !p.bot)?.token ?? "";
        } else continue;
      }
      if (poker.turn >= 0 && g.players[poker.turn]?.bot && ["preflop", "flop", "turn", "river"].includes(poker.phase)) {
        try {
          const action = choosePokerBotAction(poker, poker.turn);
          actPoker(poker, poker.turn, action.type, action.type === "raise" ? action.amount : undefined);
          room.pokerTurnStartedAt = now();
          g.phase = poker.phase === "preflop" || poker.phase === "flop" || poker.phase === "turn" || poker.phase === "river" ? "playing" : poker.phase;
          g.turn = poker.turn;
          if (poker.phase === "handOver") room.nextAt = now() + 3500;
          broadcast(room);
        } catch (error) { console.error(error); }
      }
      continue;
    }
    if (g.phase === "handOver" && room.nextAt && now() >= room.nextAt) {
      room.nextAt = undefined;
      try {
        startHand(g);
        setDeadline(room);
        broadcast(room);
      } catch {
        /* sala incompleta */
      }
      continue;
    }
    const disconnected = g.players.filter((p) => p && !p.connected && !p.bot);
    if (disconnected.length) {
      if (room.pauseUntil && now() >= room.pauseUntil) {
        disconnected.forEach((p) => {
          p!.bot = true;
        });
        room.pauseUntil = undefined;
        if (g.players.find((p) => p?.token === room.hostToken)?.bot)
          room.hostToken = g.players.find((p) => p && !p.bot)?.token ?? "";
        setDeadline(room);
        broadcast(room);
      } else continue;
    }
    let seat =
      g.phase === "playing"
        ? g.turn
        : g.phase === "bet"
          ? g.config.rules.response === "turn"
            ? (g.turn + 1) % g.config.seats
            : g.players.findIndex(
                (p, i) => p?.bot && teamOf(i) !== g.bet?.proposer,
              )
          : g.phase === "special"
            ? g.players.findIndex(
                (p, i) => p?.bot && teamOf(i) === g.specialTeam,
              )
            : -1;
    const timedOut = !!g.deadline && now() >= g.deadline;
    if (timedOut && seat < 0)
      seat =
        g.phase === "bet"
          ? g.config.rules.response === "turn"
            ? (g.turn + 1) % g.config.seats
            : g.players.findIndex((p, i) => p && teamOf(i) !== g.bet?.proposer)
          : g.phase === "special"
            ? g.players.findIndex((p, i) => p && teamOf(i) === g.specialTeam)
            : -1;
    if (seat >= 0 && (g.players[seat]?.bot || timedOut)) {
      try {
        if (botStep(g, seat)) {
          if (g.phase === "handOver") room.nextAt = now() + 3500;
          setDeadline(room);
          broadcast(room);
        }
      } catch (error) {
        console.error(error);
      }
    }
  }
}, 900);

app.get("/api/health", (_, res) => res.json({ ok: true, rooms: rooms.size }));
const clientDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../client",
);
app.use(express.static(clientDir));
app.get("*", (_, res) => res.sendFile(path.join(clientDir, "index.html")));
server.listen(port, "0.0.0.0", () => {
  console.log(`Truco LAN em http://localhost:${port}`);
  for (const group of Object.values(os.networkInterfaces()))
    for (const address of group ?? [])
      if (address.family === "IPv4" && !address.internal)
        console.log(`Acesse: http://${address.address}:${port}`);
});
