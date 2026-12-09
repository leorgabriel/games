import type { PokerCard as Card } from "../../../../games/poker/engine/poker";

const suits = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" };
export function PokerCard({ card, back = false, fourColor = false, compact = false }: {
  card?: Card; back?: boolean; fourColor?: boolean; compact?: boolean;
}) {
  const rank = card ? ({ 11: "J", 12: "Q", 13: "K", 14: "A" } as Record<number, string>)[card.rank] ?? String(card.rank) : "";
  const color = card?.suit === "hearts" ? "red" : card?.suit === "diamonds" ? (fourColor ? "blue" : "red") : card?.suit === "clubs" ? (fourColor ? "green" : "black") : "black";
  return <div className={`ps-card ${back || !card ? "is-back" : ""} suit-${color} ${compact ? "compact" : ""}`} aria-label={back ? "Carta virada" : card ? `${rank} ${suits[card.suit]}` : "Espaço de carta"}>
    {back || !card ? <span className="ps-card-backmark">T</span> : <><span className="ps-card-corner">{rank}<i>{suits[card.suit]}</i></span><span className="ps-card-center">{suits[card.suit]}</span><span className="ps-card-corner bottom">{rank}<i>{suits[card.suit]}</i></span></>}
  </div>;
}
