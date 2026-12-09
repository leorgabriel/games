import { isWildcard, winningGroups, type CachetaAction, type CachetaCard, type CachetaGame } from "./cacheta.js";

function handScore(cards: CachetaCard[], vira: CachetaCard): number {
  let score = 0;
  for (const card of cards) {
    if (isWildcard(card, vira)) { score += 8; continue; }
    for (const other of cards) {
      if (other.id === card.id || isWildcard(other, vira)) continue;
      if (other.rank === card.rank && other.suit !== card.suit) score += 3;
      if (other.suit === card.suit && Math.abs(other.rank - card.rank) <= 2) score += 2;
      if (other.suit === card.suit && [2, 3].includes(other.rank) && card.rank === 14) score += 1;
    }
  }
  return score;
}
function bestDiscard(cards: CachetaCard[], vira: CachetaCard) {
  return cards.map((card) => ({ card, remaining: cards.filter((c) => c.id !== card.id) }))
    .sort((a, b) => handScore(b.remaining, vira) - handScore(a.remaining, vira))[0];
}
export function chooseCachetaBotAction(game: CachetaGame, seat: number): CachetaAction {
  const hand = game.hands[seat];
  if (!game.drawn) {
    const top = game.discard.at(-1);
    if (top) {
      const withTop = [...hand, top];
      const best = bestDiscard(withTop, game.vira);
      if (withTop.some((card) => winningGroups(withTop.filter((c) => c.id !== card.id), game.vira)) ||
          handScore(best.remaining, game.vira) > handScore(hand, game.vira))
        return { type: "draw", source: "discard" };
    }
    return { type: "draw", source: game.stock.length || game.discard.length > 1 ? "stock" : "discard" };
  }
  for (const card of hand) {
    if (winningGroups(hand.filter((c) => c.id !== card.id), game.vira)) return { type: "knock", cardId: card.id };
  }
  return { type: "discard", cardId: bestDiscard(hand, game.vira).card.id };
}
