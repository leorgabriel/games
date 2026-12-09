import type { PokerCard as Card } from "../../../../games/poker/engine/poker";
import { PokerCard } from "./PokerCard";
import { PokerChips, money } from "./PokerChips";

export type SeatView = { chips: number; folded: boolean; allIn: boolean; inHand: boolean; streetBet: number; revealed: Card[] };
export function PokerSeat({ seat, name, info, human, turn, dealer, dealerMoving, blind, betDirection, cards, handLabel, winner, bubble, status, timer, fourColor, actionRef, onHoleRef, onCardRef }: {
  seat: number; name: string; info: SeatView; human: boolean; turn: boolean; dealer: boolean; blind?: "SB" | "BB";
  dealerMoving?: boolean; betDirection: "top" | "bottom" | "left" | "right"; cards: Card[]; handLabel?: string | null; winner: boolean; bubble?: string; status?: string; timer: number; fourColor: boolean;
  actionRef?: (node: HTMLDivElement | null) => void; onHoleRef?: (node: HTMLDivElement | null) => void; onCardRef?: (node: HTMLDivElement | null, index: number) => void;
}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return <div ref={actionRef} className={`ps-seat ${human ? "human" : ""} ${turn ? "is-turn" : ""} ${info.folded ? "is-folded" : ""} ${winner ? "is-winner" : ""} ${info.allIn ? "is-allin" : ""}`} data-seat={seat}>
    <div className="ps-seat-top"><div className="ps-avatar">{initials || "♠"}{turn && <svg className="ps-timer" viewBox="0 0 100 100" aria-hidden="true"><circle className="track" cx="50" cy="50" r="46"/><circle className={`progress ${timer < .25 ? "urgent" : ""}`} cx="50" cy="50" r="46" style={{ strokeDashoffset: `${289 * (1 - timer)}` }}/></svg>}{dealer && <i className={`ps-dealer ${dealerMoving ? "moving" : ""}`}>D</i>}{blind && <i className="ps-blind">{blind}</i>}</div>
      <div className="ps-seat-identity"><strong title={name}>{name}{human ? " · você" : ""}</strong><span><PokerChips small />{money(info.chips)}</span>{(info.folded || info.allIn || info.chips <= 0) && <small>{info.folded ? "Fold" : info.allIn ? "All-in" : "Eliminado"}</small>}</div></div>
    {info.inHand && <div ref={onHoleRef} className={`ps-hole ${human ? "my-hole" : ""}`}>
      {cards.length ? cards.map((card, index) => <div key={card.id} ref={(node) => onCardRef?.(node, index)} className="ps-hole-card">{human ? <div className="ps-card-flip"><div className="ps-card-flip-face back"><PokerCard back compact /></div><div className="ps-card-flip-face front"><PokerCard card={card} fourColor={fourColor} compact /></div></div> : <PokerCard card={card} fourColor={fourColor} compact />}</div>) : !info.folded && [0, 1].map((index) => <div key={index} ref={(node) => onCardRef?.(node, index)} className="ps-hole-card"><PokerCard back compact /></div>)}
    </div>}
    {handLabel && <span className="ps-hand-label">{handLabel}</span>}
    {bubble && <span className="ps-action-bubble">{bubble}</span>}
    {status && <span className="ps-status-tag">{status}</span>}
    {info.streetBet > 0 && <div key={info.streetBet} className={`ps-seat-bet ${betDirection}`}><PokerChips small />{money(info.streetBet)}</div>}
  </div>;
}
