import { randomBytes } from "node:crypto";
import type { Player } from "../../../shared/player.js";

export type PokerRank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export type PokerSuit = "clubs" | "diamonds" | "hearts" | "spades";
export type PokerCard = { id: string; rank: PokerRank; suit: PokerSuit };
export type PokerSettings = {
  startingStack: number;
  smallBlind: number;
  bigBlind: number;
  levelMinutes: number;
};
export type PokerStreet = "preflop" | "flop" | "turn" | "river" | "showdown" | "handOver" | "finished";
export type PokerSeat = {
  chips: number;
  hole: PokerCard[];
  folded: boolean;
  allIn: boolean;
  streetBet: number;
  committed: number;
  actedAtBet?: number;
};
export type PotResult = { amount: number; winners: number[] };
export type PokerGame = {
  players: (Player | null)[];
  seats: PokerSeat[];
  settings: PokerSettings;
  phase: PokerStreet;
  board: PokerCard[];
  button: number;
  smallBlind: number;
  bigBlind: number;
  level: number;
  startedAt: number;
  handNumber: number;
  turn: number;
  pot: number;
  currentBet: number;
  lastFullRaise: number;
  deck: PokerCard[];
  log: string[];
  lastAction?: string;
  actionId: number;
  lastActionSeat?: number;
  lastActionKind?: "fold" | "check" | "call" | "raise" | "allin";
  results: PotResult[];
  showdownReached: boolean;
  winner?: number;
};

const suits: PokerSuit[] = ["clubs", "diamonds", "hearts", "spades"];
export const pokerDeck = (): PokerCard[] => suits.flatMap((suit) =>
  Array.from({ length: 13 }, (_, i) => {
    const rank = (i + 2) as PokerRank;
    return { id: `${rank}-${suit}`, rank, suit };
  }),
);
const secureRandom = () => randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
const shufflePoker = (cards: PokerCard[], random: () => number) => {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
const note = (g: PokerGame, message: string) => {
  g.log.push(message);
  if (g.log.length > 35) g.log.shift();
};
const next = (g: PokerGame, seat: number, predicate: (i: number) => boolean) => {
  for (let step = 1; step <= g.seats.length; step++) {
    const i = (seat + step + g.seats.length) % g.seats.length;
    if (predicate(i)) return i;
  }
  return -1;
};
const contenders = (g: PokerGame) => g.seats.flatMap((s, i) => s.hole.length && !s.folded ? [i] : []);
const canAct = (g: PokerGame, i: number) => !!g.players[i] && !g.seats[i].folded && !g.seats[i].allIn && g.seats[i].chips > 0;
const post = (g: PokerGame, seat: number, amount: number) => {
  const player = g.seats[seat];
  const paid = Math.min(amount, player.chips);
  player.chips -= paid;
  player.streetBet += paid;
  player.committed += paid;
  g.pot += paid;
  if (player.chips === 0) player.allIn = true;
  return paid;
};

export function createPokerGame(players: (Player | null)[], settings: PokerSettings): PokerGame {
  const count = players.filter(Boolean).length;
  if (players.length < 2 || players.length > 9 || count < 2) throw new Error("O pôquer precisa de pelo menos dois jogadores");
  if (!Number.isInteger(settings.startingStack) || settings.startingStack < 100 || settings.startingStack > 1_000_000) throw new Error("Pilha inicial inválida");
  if (!Number.isInteger(settings.smallBlind) || settings.smallBlind < 1 || !Number.isInteger(settings.bigBlind) || settings.bigBlind <= settings.smallBlind) throw new Error("Blinds inválidos");
  if (!Number.isInteger(settings.levelMinutes) || settings.levelMinutes < 1 || settings.levelMinutes > 120) throw new Error("Duração dos níveis inválida");
  return {
    players: players.map((p) => p ? { ...p } : null),
    seats: players.map((player) => ({ chips: player ? settings.startingStack : 0, hole: [], folded: false, allIn: false, streetBet: 0, committed: 0 })),
    settings: { ...settings }, phase: "handOver", board: [], button: -1,
    smallBlind: settings.smallBlind, bigBlind: settings.bigBlind, level: 0,
    startedAt: 0, handNumber: 0, turn: -1, pot: 0, currentBet: 0,
    lastFullRaise: settings.bigBlind, deck: [], log: [], results: [], showdownReached: false, actionId: 0,
  };
}

export function startPokerHand(g: PokerGame, now = Date.now(), random = secureRandom): void {
  if (g.phase === "finished") throw new Error("Torneio encerrado");
  const alive = g.seats.flatMap((s, i) => s.chips > 0 && g.players[i] ? [i] : []);
  if (alive.length < 2) {
    g.winner = alive[0]; g.phase = "finished";
    if (g.winner !== undefined) note(g, `${g.players[g.winner]?.name} venceu o torneio!`);
    return;
  }
  g.handNumber++;
  g.level = Math.floor((now - g.startedAt) / (g.settings.levelMinutes * 60_000));
  // Gradual schedule anchored at 50/100; custom starting blinds scale proportionally.
  const factors = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];
  let factor = factors[Math.min(g.level, factors.length - 1)];
  if (g.level >= factors.length) {
    for (let level = factors.length; level <= g.level; level++) factor *= level % 2 === 1 ? 1.5 : 4 / 3;
  }
  g.smallBlind = Math.max(1, Math.round(g.settings.smallBlind * factor));
  g.bigBlind = Math.max(g.smallBlind + 1, Math.round(g.settings.bigBlind * factor));
  if (g.button < 0 || g.seats[g.button].chips <= 0) g.button = alive[0];
  else g.button = next(g, g.button, (i) => g.seats[i].chips > 0);
  g.deck = shufflePoker(pokerDeck(), random);
  g.board = []; g.pot = 0; g.currentBet = 0; g.lastFullRaise = g.bigBlind;
  g.results = []; g.lastAction = undefined; g.showdownReached = false;
  for (const seat of g.seats) {
    seat.hole = []; seat.folded = seat.chips === 0; seat.allIn = false;
    seat.streetBet = 0; seat.committed = 0; seat.actedAtBet = undefined;
  }
  for (let round = 0; round < 2; round++)
    for (const i of alive) g.seats[i].hole.push(g.deck.pop()!);
  const sb = alive.length === 2 ? g.button : next(g, g.button, (i) => g.seats[i].chips > 0);
  const bb = next(g, sb, (i) => g.seats[i].chips > 0);
  post(g, sb, g.smallBlind); post(g, bb, g.bigBlind);
  g.currentBet = g.bigBlind;
  g.phase = "preflop";
  const firstPreflop = alive.length === 2 ? g.button : next(g, bb, (i) => canAct(g, i));
  g.turn = firstPreflop >= 0 && canAct(g, firstPreflop) ? firstPreflop : next(g, firstPreflop, (i) => canAct(g, i));
  note(g, `Mão ${g.handNumber}: blinds ${g.smallBlind}/${g.bigBlind}.`);
  if (g.turn < 0) advance(g);
}

export function startPokerTournament(g: PokerGame, now = Date.now(), random = secureRandom): void {
  if (g.handNumber !== 0 || g.phase !== "handOver") throw new Error("Torneio já iniciado");
  g.startedAt = now;
  g.button = -1;
  startPokerHand(g, now, random);
}

type HandScore = number[];
export function evaluatePokerHand(cards: PokerCard[]): HandScore {
  if (cards.length !== 5) throw new Error("A mão precisa ter cinco cartas");
  const values = cards.map((c) => c.rank).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  values.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1));
  const groups = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const unique = [...new Set(values)];
  const straightHigh = unique.length === 5 && unique[0] - unique[4] === 4 ? unique[0] : unique.join(",") === "14,5,4,3,2" ? 5 : 0;
  if (flush && straightHigh) return [8, straightHigh];
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0]];
  if (flush) return [5, ...values];
  if (straightHigh) return [4, straightHigh];
  if (groups[0][1] === 3) return [3, groups[0][0], ...groups.slice(1).map(([v]) => v).sort((a, b) => b - a)];
  if (groups[0][1] === 2 && groups[1][1] === 2) return [2, Math.max(groups[0][0], groups[1][0]), Math.min(groups[0][0], groups[1][0]), groups[2][0]];
  if (groups[0][1] === 2) return [1, groups[0][0], ...groups.slice(1).map(([v]) => v).sort((a, b) => b - a)];
  return [0, ...values];
}
const compare = (a: HandScore, b: HandScore) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};
export function bestPokerHand(cards: PokerCard[]): HandScore {
  if (cards.length < 5 || cards.length > 7) throw new Error("São necessárias de cinco a sete cartas");
  let best: HandScore | undefined;
  for (let a = 0; a < cards.length - 4; a++) for (let b = a + 1; b < cards.length - 3; b++)
    for (let c = b + 1; c < cards.length - 2; c++) for (let d = c + 1; d < cards.length - 1; d++)
      for (let e = d + 1; e < cards.length; e++) {
        const score = evaluatePokerHand([cards[a], cards[b], cards[c], cards[d], cards[e]]);
        if (!best || compare(score, best) > 0) best = score;
      }
  return best!;
}

function award(g: PokerGame, showdown = false) {
  g.showdownReached = showdown;
  const eligible = contenders(g);
  const levels = [...new Set(g.seats.map((s) => s.committed).filter((n) => n > 0))].sort((a, b) => a - b);
  let previous = 0;
  for (const level of levels) {
    const contributors = g.seats.map((s) => Math.min(s.committed, level) - Math.min(s.committed, previous));
    const amount = contributors.reduce((sum, n) => sum + n, 0);
    let candidates = eligible.filter((i) => g.seats[i].committed >= level);
    if (!candidates.length) candidates = eligible;
    let winners = candidates;
    if (g.board.length === 5 && candidates.length > 1) {
      const scores = candidates.map((i) => [i, bestPokerHand([...g.seats[i].hole, ...g.board])] as const);
      const best = scores.reduce((a, b) => compare(a[1], b[1]) >= 0 ? a : b)[1];
      winners = scores.filter(([, score]) => compare(score, best) === 0).map(([i]) => i);
    }
    const share = Math.floor(amount / winners.length), odd = amount % winners.length;
    winners.forEach((i) => { g.seats[i].chips += share; });
    let cursor = g.button;
    for (let n = 0; n < odd; n++) {
      cursor = next(g, cursor, (i) => winners.includes(i));
      g.seats[cursor].chips++;
    }
    g.results.push({ amount, winners });
    previous = level;
  }
  g.pot = 0;
  const alive = g.seats.flatMap((s, i) => s.chips > 0 && g.players[i] ? [i] : []);
  if (alive.length <= 1) {
    g.winner = alive[0]; g.phase = "finished";
    if (g.winner !== undefined) note(g, `${g.players[g.winner]?.name} venceu o torneio!`);
  } else {
    g.phase = "handOver";
    note(g, g.results.map((r) => `${r.amount} ficha${r.amount === 1 ? "" : "s"} para ${r.winners.map((i) => g.players[i]?.name).join(" e ")}`).join(" · "));
  }
}

function dealStreet(g: PokerGame) {
  g.seats.forEach((s) => { s.streetBet = 0; s.actedAtBet = undefined; });
  g.currentBet = 0; g.lastFullRaise = g.bigBlind;
  if (g.phase === "preflop") { g.deck.pop(); g.board.push(g.deck.pop()!, g.deck.pop()!, g.deck.pop()!); g.phase = "flop"; }
  else if (g.phase === "flop") { g.deck.pop(); g.board.push(g.deck.pop()!); g.phase = "turn"; }
  else if (g.phase === "turn") { g.deck.pop(); g.board.push(g.deck.pop()!); g.phase = "river"; }
  else { g.phase = "showdown"; award(g, true); return; }
  g.turn = next(g, g.button, (i) => canAct(g, i));
  const actionable = g.seats.filter((s) => !s.folded && !s.allIn).length;
  if (g.turn < 0 || actionable < 2) { while (g.board.length < 5) { g.deck.pop(); g.board.push(g.deck.pop()!); } award(g, true); }
}
function advance(g: PokerGame) {
  const alive = contenders(g);
  if (alive.length === 1) { g.results = [{ amount: g.pot, winners: alive }]; g.seats[alive[0]].chips += g.pot; g.pot = 0; g.phase = "handOver"; note(g, `${g.players[alive[0]]?.name} levou o pote sem showdown.`); return; }
  if (g.seats.every((s) => s.folded || s.allIn || s.actedAtBet !== undefined && s.streetBet === g.currentBet)) dealStreet(g);
  else g.turn = next(g, g.turn, (i) => canAct(g, i) && (g.seats[i].streetBet < g.currentBet || g.seats[i].actedAtBet === undefined));
}

export function actPoker(g: PokerGame, seat: number, action: "fold" | "check" | "call" | "raise" | "allin", raiseTo?: number) {
  if (["handOver", "finished", "showdown"].includes(g.phase) || g.turn !== seat || !canAct(g, seat)) throw new Error("Ação indisponível");
  const player = g.seats[seat]; const name = g.players[seat]?.name ?? "Jogador";
  if (action === "fold") { player.folded = true; player.actedAtBet = g.currentBet; g.lastAction = `${name} desistiu`; }
  else if (action === "check") {
    if (player.streetBet !== g.currentBet) throw new Error("Não é possível passar: há aposta para pagar");
    player.actedAtBet = g.currentBet; g.lastAction = `${name} passou`;
  } else if (action === "call") {
    const paid = post(g, seat, g.currentBet - player.streetBet); player.actedAtBet = g.currentBet;
    g.lastAction = player.allIn ? `${name} foi all-in pagando ${paid}` : `${name} pagou ${paid}`;
  } else {
    const minTo = g.currentBet === 0 ? g.bigBlind : g.currentBet + g.lastFullRaise;
    const target = action === "allin" ? player.streetBet + player.chips : Number(raiseTo);
    if (!Number.isInteger(target) || target <= g.currentBet || target > player.streetBet + player.chips) throw new Error("Valor de aposta inválido");
    if ((action === "raise" || action === "allin") && player.actedAtBet !== undefined && g.currentBet - player.actedAtBet < g.lastFullRaise) throw new Error("A ação não foi reaberta para aumento");
    if (target < minTo && target !== player.streetBet + player.chips) throw new Error(`Aumento mínimo até ${minTo}`);
    const oldBet = g.currentBet; post(g, seat, target - player.streetBet);
    const increase = g.seats[seat].streetBet - oldBet;
    if (increase >= g.lastFullRaise) { g.lastFullRaise = increase; for (const s of g.seats) s.actedAtBet = undefined; }
    player.actedAtBet = g.seats[seat].streetBet; g.currentBet = g.seats[seat].streetBet;
    g.lastAction = `${name} ${player.allIn ? "foi all-in" : "aumentou para"} ${g.currentBet}`;
  }
  note(g, g.lastAction); advance(g);
  g.actionId++;
  g.lastActionSeat = seat;
  g.lastActionKind = action;
}
