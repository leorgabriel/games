export const ranks = [
  "4",
  "5",
  "6",
  "7",
  "Q",
  "J",
  "K",
  "A",
  "2",
  "3",
] as const;
export const suits = ["clubs", "hearts", "spades", "diamonds"] as const;
export type Rank = (typeof ranks)[number];
export type Suit = (typeof suits)[number];
export type Card = { id: string; rank: Rank; suit: Suit };
export type Variant = "paulista" | "mineiro";
export const deck = (): Card[] =>
  suits.flatMap((suit) =>
    ranks.map((rank) => ({ id: `${rank}-${suit}`, rank, suit })),
  );
export const nextRank = (rank: Rank): Rank =>
  ranks[(ranks.indexOf(rank) + 1) % ranks.length];

export function strength(card: Card, variant: Variant, vira?: Card): number {
  if (variant === "paulista") {
    if (!vira) throw new Error("Vira obrigatória no Paulista");
    if (card.rank === nextRank(vira.rank))
      return 20 + (4 - suits.indexOf(card.suit));
    return ranks.indexOf(card.rank);
  }
  if (card.rank === "4" && card.suit === "clubs") return 23;
  if (card.rank === "7" && card.suit === "hearts") return 22;
  if (card.rank === "A" && card.suit === "spades") return 21;
  if (card.rank === "7" && card.suit === "diamonds") return 20;
  return ranks.indexOf(card.rank);
}

export function shuffle(cards: Card[], random: () => number): Card[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
