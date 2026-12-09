import { randomBytes } from "node:crypto";
import type { Player } from "../../../shared/player.js";
import type { PokerRank } from "../../poker/engine/poker.js";
import { blackjackValue } from "./blackjack-value.js";
export { blackjackValue } from "./blackjack-value.js";

export type BlackjackCard = { id: string; rank: PokerRank; suit: "clubs" | "diamonds" | "hearts" | "spades" };
export type BlackjackSettings = { startingStack: number; minBet: number; maxBet: number };
export type BlackjackPhase = "betting" | "insurance" | "acting" | "settled";
export type BlackjackHand = { cards: BlackjackCard[]; bet: number; status: "active" | "stand" | "bust" | "surrender" | "blackjack"; split: boolean; result?: "win" | "lose" | "push" | "blackjack" | "surrender"; returned?: number };
export type BlackjackSeat = { chips: number; hands: BlackjackHand[]; insurance: number; responded: boolean };
export type BlackjackAction = { type: "bet"; amount: number } | { type: "skip" } | { type: "insurance"; take: boolean } | { type: "hit" | "stand" | "double" | "split" | "surrender" } | { type: "rebuy" };
export type BlackjackGame = { players: (Player | null)[]; settings: BlackjackSettings; seats: BlackjackSeat[]; dealer: BlackjackCard[]; deck: BlackjackCard[]; phase: BlackjackPhase; handNumber: number; turn: number; handIndex: number; actionId: number; lastEvent?: { id: number; type: string; seat?: number; text: string }; log: string[] };

const random = () => randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
const note = (g: BlackjackGame, text: string, type = "note", seat?: number) => { g.log.push(text); g.log = g.log.slice(-45); g.lastEvent = { id: ++g.actionId, type, seat, text }; };
const draw = (g: BlackjackGame) => { if (!g.deck.length) g.deck = shuffle(shoe()); return g.deck.pop()!; };
const shoe = (): BlackjackCard[] => Array.from({ length: 6 }, (_, deck) => (["clubs", "diamonds", "hearts", "spades"] as const).flatMap((suit) => Array.from({ length: 13 }, (_, index) => ({ id: `${deck}-${suit}-${index + 2}`, rank: (index + 2) as PokerRank, suit })))).flat(2);
const shuffle = (cards: BlackjackCard[]) => { const copy = [...cards]; for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; } return copy; };
const natural = (hand: BlackjackHand) => !hand.split && hand.cards.length === 2 && blackjackValue(hand.cards).total === 21;
const dealerNatural = (g: BlackjackGame) => g.dealer.length === 2 && blackjackValue(g.dealer).total === 21;
const order = (g: BlackjackGame) => g.seats.flatMap((seat, i) => seat.hands.map((hand, j) => hand.status === "active" ? [i, j] as const : null).filter((entry): entry is readonly [number, number] => entry !== null));
function nextTurn(g: BlackjackGame) {
  const next = order(g)[0];
  if (next) { g.phase = "acting"; [g.turn, g.handIndex] = next; return; }
  g.turn = -1; g.handIndex = -1;
  const live = g.seats.some((seat) => seat.hands.some((hand) => hand.status === "stand" || hand.status === "blackjack"));
  if (live && !dealerNatural(g)) while (blackjackValue(g.dealer).total < 17) g.dealer.push(draw(g));
  settle(g);
}
function settle(g: BlackjackGame) {
  g.phase = "settled"; g.turn = -1; g.handIndex = -1;
  const dealer = blackjackValue(g.dealer).total; const dj = dealerNatural(g);
  g.seats.forEach((seat, seatIndex) => {
    if (seat.insurance) {
      if (dj) seat.chips += seat.insurance * 3;
      note(g, `${g.players[seatIndex]?.name}: seguro ${dj ? `pagou ${seat.insurance * 2}` : "perdido"}.`, "insurance-result", seatIndex);
    }
    seat.hands.forEach((hand) => {
      const total = blackjackValue(hand.cards).total; let returned = 0;
      if (hand.status === "surrender") { hand.result = "surrender"; returned = hand.bet / 2; }
      else if (hand.status === "bust") hand.result = "lose";
      else if (dj) { hand.result = natural(hand) ? "push" : "lose"; returned = natural(hand) ? hand.bet : 0; }
      else if (natural(hand)) { hand.result = "blackjack"; returned = hand.bet * 2.5; }
      else if (dealer > 21 || total > dealer) { hand.result = "win"; returned = hand.bet * 2; }
      else if (total === dealer) { hand.result = "push"; returned = hand.bet; }
      else hand.result = "lose";
      hand.returned = returned; seat.chips += returned;
    });
    if (seat.hands.length) note(g, `${g.players[seatIndex]?.name}: ${seat.hands.map((h) => h.result).join(", ")}.`, "result", seatIndex);
  });
  note(g, `Dealer: ${dealer > 21 ? "estourou" : dealer}.`, "settled");
}
export function createBlackjackGame(players: (Player | null)[], settings: BlackjackSettings): BlackjackGame {
  if (players.length < 1 || players.length > 7 || !players.some(Boolean)) throw new Error("Mesa de blackjack inválida");
  if (![settings.startingStack, settings.minBet, settings.maxBet].every((n) => Number.isSafeInteger(n) && n > 0) || settings.minBet > settings.maxBet || settings.maxBet > settings.startingStack || settings.startingStack > 1_000_000) throw new Error("Limites de aposta inválidos");
  const g: BlackjackGame = { players, settings, seats: players.map((player) => ({ chips: player ? settings.startingStack : 0, hands: [], insurance: 0, responded: false })), dealer: [], deck: shuffle(shoe()), phase: "betting", handNumber: 0, turn: -1, handIndex: -1, actionId: 0, log: [] };
  startBlackjackRound(g); return g;
}
export function startBlackjackRound(g: BlackjackGame) {
  if (g.phase !== "settled" && g.handNumber) throw new Error("Rodada em andamento");
  if (g.deck.length < 78) g.deck = shuffle(shoe());
  g.phase = "betting"; g.handNumber++; g.turn = -1; g.handIndex = -1; g.dealer = [];
  g.seats.forEach((seat) => { seat.hands = []; seat.insurance = 0; seat.responded = false; });
  note(g, `Rodada ${g.handNumber}: façam suas apostas.`, "round");
}
function deal(g: BlackjackGame) {
  const active = g.seats.flatMap((seat, i) => seat.hands.length ? [i] : []);
  if (!active.length) { g.phase = "settled"; startBlackjackRound(g); return; }
  for (let round = 0; round < 2; round++) { for (const i of active) g.seats[i].hands[0].cards.push(draw(g)); g.dealer.push(draw(g)); }
  g.seats.forEach((seat) => seat.hands.forEach((hand) => { if (natural(hand)) hand.status = "blackjack"; }));
  note(g, "Cartas distribuídas.", "deal");
  if (g.dealer[0].rank === 14) { g.phase = "insurance"; g.turn = active[0]; active.forEach((i) => { g.seats[i].responded = false; }); }
  else if (g.dealer[0].rank >= 10 && dealerNatural(g)) settle(g);
  else nextTurn(g);
}
function afterInsurance(g: BlackjackGame) {
  const next = g.seats.findIndex((seat) => seat.hands.length > 0 && !seat.responded);
  if (next >= 0) { g.turn = next; return; }
  if (dealerNatural(g)) settle(g); else nextTurn(g);
}
export function actBlackjack(g: BlackjackGame, seatIndex: number, action: BlackjackAction) {
  const seat = g.seats[seatIndex]; const player = g.players[seatIndex];
  if (!seat || !player) throw new Error("Assento indisponível");
  if (action.type === "rebuy") { if (g.phase !== "betting" || seat.hands.length || seat.chips >= g.settings.minBet) throw new Error("Recarga indisponível"); seat.chips = g.settings.startingStack; note(g, `${player.name} recarregou as fichas.`, "rebuy", seatIndex); return; }
  if (g.phase === "betting") {
    if (seat.responded || !["bet", "skip"].includes(action.type)) throw new Error("Aposta indisponível");
    if (action.type === "bet") {
      if (!Number.isInteger(action.amount) || action.amount < g.settings.minBet || action.amount > g.settings.maxBet || action.amount > seat.chips) throw new Error("Valor de aposta inválido");
      seat.chips -= action.amount; seat.hands = [{ cards: [], bet: action.amount, status: "active", split: false }];
      note(g, `${player.name} apostou ${action.amount}.`, "bet", seatIndex);
    } else note(g, `${player.name} ficou de fora da rodada.`, "skip", seatIndex);
    seat.responded = true;
    if (g.seats.every((s, i) => !g.players[i] || s.responded)) deal(g);
    return;
  }
  if (g.phase === "insurance") {
    if (seatIndex !== g.turn || action.type !== "insurance") throw new Error("Seguro indisponível");
    if (action.take) { const wager = seat.hands[0].bet / 2; if (seat.chips < wager) throw new Error("Fichas insuficientes"); seat.chips -= wager; seat.insurance = wager; }
    seat.responded = true; note(g, `${player.name} ${action.take ? "aceitou" : "recusou"} o seguro.`, "insurance", seatIndex); afterInsurance(g); return;
  }
  if (g.phase !== "acting" || seatIndex !== g.turn) throw new Error("Não é sua vez");
  const hand = seat.hands[g.handIndex]; if (!hand || hand.status !== "active") throw new Error("Mão indisponível");
  if (action.type === "hit") { hand.cards.push(draw(g)); if (blackjackValue(hand.cards).total >= 21) hand.status = blackjackValue(hand.cards).total > 21 ? "bust" : "stand"; note(g, `${player.name} pediu carta.`, "hit", seatIndex); }
  else if (action.type === "stand") { hand.status = "stand"; note(g, `${player.name} parou.`, "stand", seatIndex); }
  else if (action.type === "double") { if (hand.cards.length !== 2 || seat.chips < hand.bet) throw new Error("Não é possível dobrar"); seat.chips -= hand.bet; hand.bet *= 2; hand.cards.push(draw(g)); hand.status = blackjackValue(hand.cards).total > 21 ? "bust" : "stand"; note(g, `${player.name} dobrou.`, "double", seatIndex); }
  else if (action.type === "split") { if (hand.cards.length !== 2 || hand.cards[0].rank !== hand.cards[1].rank || seat.hands.length >= 4 || seat.chips < hand.bet || hand.cards[0].rank === 14 && hand.split) throw new Error("Não é possível dividir"); seat.chips -= hand.bet; const second = hand.cards.pop()!; const aces = hand.cards[0].rank === 14; hand.cards.push(draw(g)); hand.split = true; const other: BlackjackHand = { cards: [second, draw(g)], bet: hand.bet, status: aces ? "stand" : "active", split: true }; if (aces) hand.status = "stand"; seat.hands.splice(g.handIndex + 1, 0, other); note(g, `${player.name} dividiu o par.`, "split", seatIndex); }
  else if (action.type === "surrender") { if (hand.cards.length !== 2 || hand.split) throw new Error("Rendição indisponível"); hand.status = "surrender"; note(g, `${player.name} se rendeu.`, "surrender", seatIndex); }
  else throw new Error("Ação indisponível");
  nextTurn(g);
}
export function blackjackOptions(g: BlackjackGame, seatIndex: number) {
  const seat = g.seats[seatIndex]; const hand = seat?.hands[g.handIndex]; const active = g.phase === "acting" && g.turn === seatIndex && hand?.status === "active";
  return { hit: active, stand: active, double: !!active && hand.cards.length === 2 && seat.chips >= hand.bet,
    split: !!active && hand.cards.length === 2 && hand.cards[0].rank === hand.cards[1].rank && seat.hands.length < 4 && seat.chips >= hand.bet && !(hand.cards[0].rank === 14 && hand.split),
    surrender: !!active && hand.cards.length === 2 && !hand.split };
}
