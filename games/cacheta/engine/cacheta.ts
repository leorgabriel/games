import { randomBytes } from "node:crypto";
import type { Player } from "../../../shared/player.js";
import type { PokerCard, PokerRank, PokerSuit } from "../../poker/engine/poker.js";

export type CachetaCard = PokerCard;
export type CachetaAction =
  | { type: "draw"; source: "stock" | "discard" }
  | { type: "discard"; cardId: string }
  | { type: "knock"; cardId: string };
export type CachetaGame = {
  players: (Player | null)[];
  hands: CachetaCard[][];
  stock: CachetaCard[];
  discard: CachetaCard[];
  vira: CachetaCard;
  turn: number;
  drawn: boolean;
  phase: "playing" | "finished";
  winner?: number;
  winningGroups: CachetaCard[][];
  actionId: number;
  lastEvent?: { id: number; type: string; seat?: number; card?: CachetaCard; text: string };
  log: string[];
};

const suits: PokerSuit[] = ["clubs", "diamonds", "hearts", "spades"];
const color = (suit: PokerSuit) => suit === "hearts" || suit === "diamonds" ? "red" : "black";
const nextRank = (rank: PokerRank) => (rank === 14 ? 2 : rank + 1);
export const cachetaDeck = (): CachetaCard[] => [0, 1].flatMap((pack) =>
  suits.flatMap((suit) => Array.from({ length: 13 }, (_, i) => ({
    id: `${pack}-${i + 2}-${suit}`, rank: (i + 2) as PokerRank, suit,
  }))),
);
const secureRandom = () => randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
const shuffle = (cards: CachetaCard[], random: () => number) => {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
export const isWildcard = (card: CachetaCard, vira: CachetaCard) =>
  card.rank === nextRank(vira.rank) && color(card.suit) === color(vira.suit);

export function isMeld(cards: CachetaCard[], vira: CachetaCard): boolean {
  if (cards.length < 3) return false;
  const naturals = cards.filter((card) => !isWildcard(card, vira));
  if (!naturals.length) return false;
  // Duplicate packs do not permit the same suit twice in a set.
  if (cards.length <= 4 && naturals.every((card) => card.rank === naturals[0].rank) &&
      new Set(naturals.map((card) => card.suit)).size === naturals.length) return true;
  if (!naturals.every((card) => card.suit === naturals[0].suit)) return false;
  for (const highAce of [false, true]) {
    const ranks = naturals.map((card) => card.rank === 14 && !highAce ? 1 : card.rank);
    if (new Set(ranks).size !== ranks.length) continue;
    for (let start = 1; start + cards.length - 1 <= 14; start++) {
      if (start <= 1 && highAce) continue;
      if (ranks.every((rank) => rank >= start && rank < start + cards.length)) return true;
    }
  }
  return false;
}

export function winningGroups(cards: CachetaCard[], vira: CachetaCard): CachetaCard[][] | null {
  if (cards.length !== 9) return null;
  const memo = new Set<number>();
  const solve = (mask: number): CachetaCard[][] | null => {
    if (mask === 0) return [];
    if (memo.has(mask)) return null;
    const first = Math.log2(mask & -mask);
    for (let subset = mask; subset; subset = (subset - 1) & mask) {
      if (!(subset & (1 << first))) continue;
      const group = cards.filter((_, i) => !!(subset & (1 << i)));
      if (group.length < 3 || !isMeld(group, vira)) continue;
      const rest = solve(mask ^ subset);
      if (rest) return [group, ...rest];
    }
    memo.add(mask);
    return null;
  };
  return solve((1 << cards.length) - 1);
}

const nextSeat = (game: CachetaGame, seat: number) => {
  for (let offset = 1; offset <= game.players.length; offset++) {
    const next = (seat + offset) % game.players.length;
    if (game.players[next]) return next;
  }
  throw new Error("Não há jogadores na mesa");
};
const announce = (game: CachetaGame, type: string, text: string, seat?: number, card?: CachetaCard) => {
  game.lastEvent = { id: ++game.actionId, type, seat, card, text };
  game.log.push(text);
  game.log = game.log.slice(-35);
};
export function createCachetaGame(players: (Player | null)[], random: () => number = secureRandom): CachetaGame {
  if (players.filter(Boolean).length < 2) throw new Error("A Cacheta precisa de dois participantes");
  const deck = shuffle(cachetaDeck(), random);
  const hands = players.map(() => [] as CachetaCard[]);
  for (let round = 0; round < 9; round++) for (let seat = 0; seat < players.length; seat++) {
    if (players[seat]) hands[seat].push(deck.pop()!);
  }
  const vira = deck.pop()!;
  const first = players.findIndex(Boolean);
  const game: CachetaGame = { players, hands, stock: deck, discard: [], vira, turn: first,
    drawn: false, phase: "playing", winningGroups: [], actionId: 0, log: [] };
  announce(game, "start", `Partida iniciada. ${players[first]!.name} começa.`);
  return game;
}
export function actCacheta(game: CachetaGame, seat: number, action: CachetaAction, random: () => number = secureRandom): void {
  if (game.phase !== "playing" || game.turn !== seat || !game.players[seat]) throw new Error("Não é sua vez");
  const hand = game.hands[seat];
  const name = game.players[seat]!.name;
  if (action?.type === "draw") {
    if (game.drawn) throw new Error("Você já comprou uma carta");
    if (action.source === "stock") {
      if (!game.stock.length && game.discard.length > 1) {
        const top = game.discard.pop()!;
        game.stock = shuffle(game.discard, random);
        game.discard = [top];
      }
      const card = game.stock.pop();
      if (!card) throw new Error("Monte vazio; compre do descarte");
      hand.push(card);
    } else if (action.source === "discard") {
      const card = game.discard.pop();
      if (!card) throw new Error("Descarte vazio");
      hand.push(card);
    } else throw new Error("Compra inválida");
    game.drawn = true;
    announce(game, "draw", `${name} comprou ${action.source === "stock" ? "do monte" : "do descarte"}.`, seat,
      action.source === "discard" ? hand.at(-1) : undefined);
    return;
  }
  if (!game.drawn || hand.length !== 10) throw new Error("Compre uma carta antes de jogar");
  const index = hand.findIndex((card) => card.id === action.cardId);
  if (index < 0) throw new Error("Carta não encontrada na sua mão");
  const remaining = hand.filter((_, i) => i !== index);
  const groups = action.type === "knock" ? winningGroups(remaining, game.vira) : null;
  if (action.type === "knock" && !groups) throw new Error("As nove cartas ainda não formam jogos válidos");
  if (action.type !== "knock" && action.type !== "discard") throw new Error("Ação inválida");
  const [card] = hand.splice(index, 1);
  game.discard.push(card);
  game.drawn = false;
  if (groups) {
    game.phase = "finished";
    game.winner = seat;
    game.winningGroups = groups;
    announce(game, "win", `${name} bateu e venceu!`, seat, card);
  } else {
    announce(game, "discard", `${name} descartou uma carta.`, seat, card);
    game.turn = nextSeat(game, seat);
  }
}
