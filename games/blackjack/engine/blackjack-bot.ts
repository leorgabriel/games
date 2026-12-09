import { blackjackOptions, blackjackValue, type BlackjackAction, type BlackjackGame } from "./blackjack.js";

/** Fixed basic-strategy approximation for six decks, dealer standing on soft 17. */
export function chooseBlackjackBotAction(g: BlackjackGame, seatIndex: number): BlackjackAction {
  const seat = g.seats[seatIndex];
  if (g.phase === "betting") return seat.chips < g.settings.minBet ? { type: "rebuy" } : { type: "bet", amount: Math.min(g.settings.maxBet, Math.max(g.settings.minBet, Math.min(seat.chips, g.settings.minBet * 2))) };
  if (g.phase === "insurance") return { type: "insurance", take: false };
  const hand = seat.hands[g.handIndex]; const value = blackjackValue(hand.cards); const dealer = g.dealer[0].rank === 14 ? 11 : Math.min(g.dealer[0].rank, 10);
  const options = blackjackOptions(g, seatIndex);
  if (options.split) {
    const rank = hand.cards[0].rank;
    if (rank === 14 || rank === 8 || rank === 9 && ![7, 10, 11].includes(dealer) || rank === 7 && dealer <= 7 || rank === 6 && dealer >= 2 && dealer <= 6 || rank === 4 && [5, 6].includes(dealer) || (rank === 2 || rank === 3) && dealer <= 7) return { type: "split" };
  }
  if (options.surrender && !value.soft && (value.total === 16 && [9, 10, 11].includes(dealer) || value.total === 15 && dealer === 10)) return { type: "surrender" };
  if (value.soft) {
    if (value.total >= 19) return { type: "stand" };
    if (value.total === 18) { if (options.double && dealer >= 3 && dealer <= 6) return { type: "double" }; return dealer >= 9 ? { type: "hit" } : { type: "stand" }; }
    if (options.double && ((value.total === 17 && dealer >= 3 && dealer <= 6) || (value.total === 15 || value.total === 16) && dealer >= 4 && dealer <= 6 || (value.total === 13 || value.total === 14) && dealer >= 5 && dealer <= 6)) return { type: "double" };
    return { type: "hit" };
  }
  if (options.double && (value.total === 11 && dealer <= 10 || value.total === 10 && dealer <= 9 || value.total === 9 && dealer >= 3 && dealer <= 6)) return { type: "double" };
  if (value.total >= 17 || value.total >= 13 && dealer <= 6 || value.total === 12 && dealer >= 4 && dealer <= 6) return { type: "stand" };
  return { type: "hit" };
}
