import type { PokerAction } from "../../../shared/protocol.js";
import { bestPokerHand, type PokerGame, type PokerSeat } from "./poker.js";

function preflopStrength(seat: PokerSeat): number {
  const [first, second] = seat.hole;
  const high = Math.max(first.rank, second.rank);
  const low = Math.min(first.rank, second.rank);
  if (high === low) return 0.55 + (high / 14) * 0.36;

  const gap = high - low;
  return Math.min(
    0.92,
    0.24 + (high / 14) * 0.23 + (low / 14) * 0.16 +
      (first.suit === second.suit ? 0.09 : 0) +
      (gap === 1 ? 0.09 : gap === 2 ? 0.055 : gap === 3 ? 0.025 : 0) +
      (high >= 12 && low >= 10 ? 0.07 : 0),
  );
}

function postflopStrength(game: PokerGame, seat: PokerSeat): number {
  const cards = [...seat.hole, ...game.board];
  const score = bestPokerHand(cards);
  const category = score[0];
  let strength = category >= 7 ? 0.98 : category === 6 ? 0.95 : category === 5 ? 0.91 : category === 4 ? 0.87 : category === 3 ? 0.83 : category === 2 ? 0.77 : category === 1 ? 0.52 + (score[1] / 14) * 0.26 : 0.28 + (score[1] / 14) * 0.14;

  if (game.board.length < 5) {
    const suits = cards.reduce<Record<string, number>>((counts, card) => {
      counts[card.suit] = (counts[card.suit] ?? 0) + 1;
      return counts;
    }, {});
    if (Math.max(...Object.values(suits)) === 4) strength += game.board.length === 4 ? 0.11 : 0.16;

    const ranks = new Set<number>(cards.map((card) => card.rank));
    if (ranks.has(14)) ranks.add(1);
    let straightWindows = 0;
    for (let high = 5; high <= 14; high++) {
      const present = Array.from({ length: 5 }, (_, i) => ranks.has(high - i)).filter(Boolean).length;
      if (present === 4) straightWindows++;
    }
    if (straightWindows > 0) strength += game.board.length === 4 ? 0.08 : 0.12;
  }

  return Math.min(0.99, strength);
}

export function choosePokerBotAction(
  game: PokerGame,
  seatIndex: number,
  random: () => number = Math.random,
): PokerAction {
  const seat = game.seats[seatIndex];
  const strength = game.phase === "preflop" ? preflopStrength(seat) : postflopStrength(game, seat);
  const callAmount = Math.max(0, game.currentBet - seat.streetBet);
  const amountToCall = Math.min(callAmount, seat.chips);
  const potOdds = amountToCall / Math.max(1, game.pot + amountToCall);
  const minRaiseTo = game.currentBet === 0 ? game.bigBlind : game.currentBet + game.lastFullRaise;
  const maxTo = seat.streetBet + seat.chips;
  const canRaise = maxTo >= minRaiseTo &&
    (seat.actedAtBet === undefined || game.currentBet - seat.actedAtBet >= game.lastFullRaise);

  if (canRaise && strength >= 0.78 && random() < (strength > 0.9 ? 0.45 : 0.22)) {
    return { type: "raise", amount: minRaiseTo };
  }
  if (callAmount === 0) return { type: "check" };

  const continueThreshold = Math.min(0.78, Math.max(0.2, potOdds + 0.12));
  if (strength >= continueThreshold || random() < Math.max(0, strength - continueThreshold) * 0.15) {
    return { type: "call" };
  }
  return { type: "fold" };
}
