export function blackjackValue(cards: { rank: number }[]) {
  let total = 0, aces = 0;
  for (const card of cards) { if (card.rank === 14) aces++; total += card.rank === 14 ? 1 : Math.min(card.rank, 10); }
  let soft = false;
  if (aces && total + 10 <= 21) { total += 10; soft = true; }
  return { total, soft };
}
