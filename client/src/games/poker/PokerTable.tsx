import { useEffect, useMemo, useRef, useState } from "react";
import { REACTION_EMOJI } from "../../../../shared/reactions";
import type { View, PokerAction } from "../../../../shared/protocol";
import { PokerCard } from "./PokerCard";
import { PokerChips, money } from "./PokerChips";
import { PokerSeat } from "./PokerSeat";
import { PokerActions } from "./PokerActions";
import { AnimationQueue, animateElement, type PokerAnimation } from "./animationQueue";
import "./poker.css";

const coordinateSets: Record<number, [number, number][]> = {
  2: [[50, 84], [50, 12]],
  3: [[50, 84], [12, 40], [88, 40]],
  4: [[50, 84], [12, 52], [50, 12], [86, 52]],
  5: [[50, 80], [12, 66], [24, 20], [76, 20], [88, 66]],
  6: [[50, 80], [15, 68], [12, 30], [50, 16], [88, 30], [85, 68]],
  7: [[50, 80], [15, 68], [12, 43], [28, 18], [72, 18], [88, 43], [85, 68]],
  8: [[50, 80], [18, 72], [12, 49], [14, 26], [39, 16], [61, 16], [86, 26], [88, 49]],
  9: [[50, 80], [20, 72], [12, 53], [12, 32], [28, 17], [50, 12], [72, 17], [88, 32], [88, 53]],
};
const streetName: Record<string, string> = { preflop: "PRÉ-FLOP", flop: "FLOP", turn: "TURN", river: "RIVER", showdown: "SHOWDOWN", handOver: "MÃO ENCERRADA", finished: "TORNEIO ENCERRADO" };
function flyChips(stage: HTMLElement | null, from: Element | null, to: Element | null, reduced: boolean) {
  if (!stage || !from || !to) return;
  const stageRect = stage.getBoundingClientRect(); const fromRect = from.getBoundingClientRect(); const toRect = to.getBoundingClientRect();
  const chip = document.createElement("span"); chip.className = "ps-flight-chips";
  chip.innerHTML = "<i></i><i></i><i></i>";
  const x = fromRect.left + fromRect.width / 2 - stageRect.left; const y = fromRect.top + fromRect.height / 2 - stageRect.top;
  const dx = toRect.left + toRect.width / 2 - stageRect.left - x; const dy = toRect.top + toRect.height / 2 - stageRect.top - y;
  chip.style.left = `${x}px`; chip.style.top = `${y}px`; stage.append(chip);
  if (reduced) { chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100 }); window.setTimeout(() => chip.remove(), 110); }
  else chip.animate([{ transform: "translate(0,0) scale(1)", opacity: 1 }, { transform: `translate(${dx}px,${dy}px) scale(.5)`, opacity: .2 }], { duration: 460, easing: "cubic-bezier(.2,.7,.2,1)" }).finished.finally(() => chip.remove());
}

export function PokerTable({ view, onAction, onLeave, chat, onChatChange, onChat, onReact }: {
  view: View; onAction: (action: PokerAction) => void; onLeave: () => void; chat: string;
  onChatChange: (message: string) => void; onChat: (message: string) => void; onReact: (reaction: string) => void;
}) {
  const poker = view.poker!;
  const me = view.mySeat ?? -1;
  const active = me >= 0 && poker.turn === me && ["preflop", "flop", "turn", "river"].includes(poker.phase);
  const self = me >= 0 ? poker.seats[me] : undefined;
  const call = Math.max(0, poker.currentBet - (self?.streetBet ?? 0));
  const [clock, setClock] = useState(Date.now());
  const [panel, setPanel] = useState<"history" | "chat">("history");
  const [fourColor, setFourColor] = useState(() => localStorage.getItem("poker-four-color") === "true");
  const [bubble, setBubble] = useState<{ seat: number; text: string; id: number } | null>(null);
  const [revealedIds, setRevealedIds] = useState<string[]>(() => poker.seats.flatMap((seat) => seat.revealed.map((card) => card.id)));
  const [animation, setAnimation] = useState<PokerAnimation | null>(null);
  const [levelToast, setLevelToast] = useState("");
  const [payout, setPayout] = useState<number | null>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const seatRefs = useRef(new Map<number, HTMLDivElement>());
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const queueRef = useRef<AnimationQueue | null>(null);
  const priorRef = useRef({ hand: Math.max(0, poker.handNumber - 1), action: poker.actionId, board: 0, level: poker.level, button: -1, phase: poker.phase, pot: poker.pot, results: poker.results.length, revealed: 0, streetBets: [] as number[] });
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const occupied = view.players.flatMap((player, seat) => player ? [seat] : []);
  const seatOrder = me >= 0 && occupied.includes(me)
    ? [me, ...occupied.filter((seat) => seat !== me).sort((a, b) =>
        (a - me + view.config.seats) % view.config.seats - (b - me + view.config.seats) % view.config.seats)]
    : occupied;
  const coords = coordinateSets[seatOrder.length] ?? coordinateSets[2];
  const coordinateBySeat = new Map(seatOrder.map((seat, index) => [seat, coords[index]]));
  const eligible = poker.seats.map((seat, i) => seat.inHand && !seat.folded ? i : -1).filter((i) => i >= 0);
  const sbSeat = eligible.length < 2 ? -1 : eligible.length === 2 ? poker.button : eligible[(eligible.indexOf(poker.button) + 1) % eligible.length];
  const bbSeat = sbSeat < 0 ? -1 : eligible[(eligible.indexOf(sbSeat) + 1) % eligible.length];
  const winners = new Set(poker.results.flatMap((r) => r.winners));
  const timer = Math.max(0, Math.min(1, 1 - (clock - poker.turnStartedAt) / 20_000));
  const playerNames = useMemo(() => view.players.map((player, i) => player?.name ?? `Assento ${i + 1}`), [view.players]);

  useEffect(() => {
    const tick = window.setInterval(() => setClock(Date.now()), 100);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    queueRef.current = new AnimationQueue((event) => {
      setAnimation(event);
      if (["action", "fold", "bet"].includes(event.kind) && event.seat !== undefined) {
        setBubble({ seat: event.seat, text: event.text ?? poker.lastAction?.replace(`${playerNames[event.seat]} `, "") ?? "Agir", id: Number(event.id) });
        window.setTimeout(() => setBubble((current) => current?.id === Number(event.id) ? null : current), reduced ? 500 : 1250);
      }
      if (event.kind === "board") {
        const node = cardRefs.current.get(`board-${event.index}`) ?? null;
        animateElement(node, [{ opacity: 0, transform: "translateY(-25px) rotateY(90deg) scale(.85)" }, { opacity: 1, transform: "translateY(0) rotateY(0) scale(1)" }], 420, reduced);
      }
      if (event.kind === "hole" && event.seat !== undefined) {
        const node = cardRefs.current.get(`seat-${event.seat}-${event.index ?? 0}`) ?? null;
        animateElement(node, [{ opacity: .1, transform: "translateY(-32px) rotate(-8deg) scale(.82)" }, { opacity: 1, transform: "translateY(0) rotate(0) scale(1)" }], 420, reduced);
      }
      if (event.kind === "fold" && event.seat !== undefined) animateElement(cardRefs.current.get(`seat-${event.seat}`) ?? null, [{ opacity: 1, transform: "translate(0,0) scale(1)" }, { opacity: 0, transform: "translate(0,-34px) scale(.7)" }], 470, reduced);
      if (event.kind === "bet" && event.seat !== undefined) {
        const seat = seatRefs.current.get(event.seat) ?? null;
        animateElement(seat, [{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }], 350, reduced);
        flyChips(document.querySelector(".ps-felt"), seat, seat?.querySelector(".ps-seat-bet") ?? null, reduced);
      }
      if (event.kind === "collect") {
        const felt = document.querySelector<HTMLElement>(".ps-felt"); const pot = felt?.querySelector(".ps-pot") ?? null;
        poker.seats.forEach((_, seat) => flyChips(felt, seatRefs.current.get(seat) ?? null, pot, reduced));
        pot?.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], { duration: reduced ? 10 : 420 });
      }
      if (event.kind === "payout" && event.seat !== undefined) {
        setPayout(event.seat); const node = seatRefs.current.get(event.seat) ?? null;
        animateElement(node, [{ filter: "brightness(1)" }, { filter: "brightness(1.8)" }, { filter: "brightness(1.15)" }], 900, reduced);
        window.setTimeout(() => setPayout(null), reduced ? 500 : 1800);
      }
      if (event.kind === "show-card" && event.cardId) {
        setRevealedIds((ids) => ids.includes(event.cardId!) ? ids : [...ids, event.cardId!]);
        window.requestAnimationFrame(() => animateElement(cardRefs.current.get(`seat-${event.seat}-${event.index}`) ?? null, [{ opacity: .5, transform: "rotateY(90deg) scale(.9)" }, { opacity: 1, transform: "rotateY(0) scale(1)" }], 500, reduced));
      }
    }, reduced);
    return () => queueRef.current?.clear();
  }, [reduced]);
  useEffect(() => {
    const prev = priorRef.current;
    if (poker.handNumber !== prev.hand) {
      queueRef.current?.enqueue({ id: `hand-${poker.handNumber}`, kind: "deal", duration: 120 });
      for (let round = 0; round < 2; round++) poker.seats.forEach((seat, i) => seat.inHand && queueRef.current?.enqueue({ id: `hole-${poker.handNumber}-${i}-${round}`, kind: "hole", seat: i, index: round, duration: 145 }));
      poker.seats.forEach((seat, i) => seat.streetBet > 0 && queueRef.current?.enqueue({ id: `blind-${poker.handNumber}-${i}`, kind: "bet", seat: i, duration: 180 }));
      setRevealedIds([]);
      if (prev.button !== poker.button) queueRef.current?.enqueue({ id: `dealer-${poker.handNumber}`, kind: "dealer", seat: poker.button, duration: 200 });
    }
    if (poker.actionId !== prev.action) {
      const kind = poker.lastActionKind === "fold" ? "fold" : ["raise", "call", "allin"].includes(poker.lastActionKind ?? "") ? "bet" : "action";
      queueRef.current?.enqueue({ id: `action-${poker.actionId}`, kind, seat: poker.lastActionSeat, text: poker.lastAction?.replace(`${playerNames[poker.lastActionSeat ?? -1]} `, "") ?? "Agir", duration: 650 });
    }
    if (poker.board.length > prev.board) {
      if (prev.streetBets.some((amount) => amount > 0)) queueRef.current?.enqueue({ id: `collect-street-${poker.handNumber}-${poker.board.length}`, kind: "collect", duration: 280 });
      for (let i = prev.board; i < poker.board.length; i++) queueRef.current?.enqueue({ id: `board-${poker.handNumber}-${i}`, kind: "board", index: i, duration: 220 });
    }
    const revealed = poker.seats.filter((seat) => seat.revealed.length).length;
    if (revealed > prev.revealed) poker.seats.forEach((seat, seatIndex) => { seat.revealed.forEach((card, index) => {
      if (!revealedIds.includes(card.id)) queueRef.current?.enqueue({ id: `reveal-${poker.handNumber}-${seatIndex}-${index}`, kind: "show-card", seat: seatIndex, index, cardId: card.id, duration: 220 });
    }); });
    if (poker.pot === 0 && prev.pot > 0 && poker.results.length) {
      queueRef.current?.enqueue({ id: `collect-${poker.handNumber}-${poker.results.length}`, kind: "collect", duration: 380 });
      const payoutWinners = [...new Set(poker.results.flatMap((result) => result.winners))];
      payoutWinners.forEach((winner, index) => queueRef.current?.enqueue({ id: `payout-${poker.handNumber}-${winner}`, kind: "payout", seat: winner, duration: index === payoutWinners.length - 1 ? 500 : 300 }));
    }
    if (poker.level !== prev.level) { setLevelToast(`Nível ${poker.level} · blinds ${money(poker.smallBlind)}/${money(poker.bigBlind)}`); queueRef.current?.enqueue({ id: `level-${poker.level}`, kind: "level", duration: 250 }); window.setTimeout(() => setLevelToast(""), 3000); }
    priorRef.current = { hand: poker.handNumber, action: poker.actionId, board: poker.board.length, level: poker.level, button: poker.button, phase: poker.phase, pot: poker.pot, results: poker.results.length, revealed, streetBets: poker.seats.map((seat) => seat.streetBet) };
  }, [poker]);
  useEffect(() => { if (panel === "history" && historyRef.current) historyRef.current.scrollTop = 0; }, [view.log, poker.results, panel]);

  const handleChat = (event: React.FormEvent) => { event.preventDefault(); const text = chat.trim(); if (text) onChat(text); };
  const payoutAmount = poker.results.reduce((sum, result) => sum + result.amount, 0);
  return <main className={`ps-table-page ${poker.phase === "showdown" || poker.handLabels.some(Boolean) ? "is-showdown" : ""}`}>
    <header className="ps-header"><div className="ps-heading"><div><small>TORNEIO · TEXAS HOLD’EM</small><h1>Mesa de pôquer</h1></div><button className="ps-leave" onClick={onLeave}>Sair da sala</button></div>
      <div className="ps-stats"><span>MÃO<strong>{poker.handNumber}</strong></span><span>NÍVEL {poker.level}<strong>{money(poker.smallBlind)} / {money(poker.bigBlind)}</strong></span><span>PRÓXIMO NÍVEL<strong>{Math.floor(Math.max(0, poker.levelEndsAt - clock) / 60000)}:{String(Math.floor(Math.max(0, poker.levelEndsAt - clock) / 1000) % 60).padStart(2, "0")}</strong></span><span>JOGADORES<strong>{poker.seats.filter((seat) => seat.chips > 0).length}</strong></span><button className="ps-color-toggle" aria-pressed={fourColor} onClick={() => { const next = !fourColor; setFourColor(next); localStorage.setItem("poker-four-color", String(next)); }}>{fourColor ? "4 cores" : "2 cores"}</button></div>
    </header>
    <section className="ps-play-area"><div className="ps-felt" data-seat-count={seatOrder.length} aria-label="Mesa de Texas Hold'em">
      <div className="ps-felt-inner" />
      <div className="ps-board"><div className="ps-pot"><PokerChips amount={poker.pot} /><span>POTE</span><strong>{money(poker.pot)}</strong></div><div className="ps-board-cards" aria-label="Cartas comunitárias">{Array.from({ length: 5 }, (_, i) => <div className="ps-board-slot" key={i} ref={(node) => { if (node) cardRefs.current.set(`board-${i}`, node); }} data-card-index={i}>{poker.board[i] ? <PokerCard card={poker.board[i]} fourColor={fourColor} /> : <span className="ps-empty-card" />}</div>)}</div><small className="ps-street">{streetName[poker.phase]}</small></div>
      {view.players.map((player, seat) => {
        if (!player) return null;
        const [x, y] = coordinateBySeat.get(seat) ?? [50, 50];
        const info = poker.seats[seat]; const own = seat === me; const revealed = own ? poker.hole : info.revealed.filter((card) => revealedIds.includes(card.id));
        const blind = seat === sbSeat ? "SB" : seat === bbSeat ? "BB" : undefined;
        const betDirection: "top" | "bottom" | "left" | "right" = x < 30 ? "right" : x > 70 ? "left" : y < 40 ? "bottom" : "top";
        const seatStatus = winners.has(seat) ? "Venceu" : info.folded ? "Fold" : info.allIn ? "All-in" : info.chips <= 0 ? "Eliminado" : "";
        return <div key={seat} className="ps-seat-anchor" data-position={y < 35 ? "top" : y > 74 ? "bottom" : "side"} style={{ left: `${x}%`, top: `${y}%` }} ref={(node) => { if (node) seatRefs.current.set(seat, node); }}>
          <PokerSeat seat={seat} name={playerNames[seat]} info={info} human={own} turn={poker.turn === seat} dealer={poker.button === seat} dealerMoving={animation?.kind === "dealer" && animation.seat === seat} blind={blind} betDirection={betDirection} cards={revealed} handLabel={poker.handLabels[seat]} winner={winners.has(seat) || payout === seat} bubble={bubble?.seat === seat ? bubble.text : undefined} status={payout === seat ? "Pote ganho" : seatStatus} timer={timer} fourColor={fourColor} actionRef={(node) => { if (node) seatRefs.current.set(seat, node); }} onHoleRef={(node) => { if (node) cardRefs.current.set(`seat-${seat}`, node); }} onCardRef={(node, index) => { if (node) cardRefs.current.set(`seat-${seat}-${index}`, node); }} />
        </div>;
      })}
      {animation?.kind === "dealer" && <span className="ps-dealer-trail" aria-hidden="true" />}
      {payout !== null && <div className="ps-flying-pot" style={{ "--payout-x": `calc((${(coordinateBySeat.get(payout) ?? [50, 50])[0]} - 50) * 1vw)`, "--payout-y": `calc((${(coordinateBySeat.get(payout) ?? [50, 50])[1]} - 49) * 1vh)` } as React.CSSProperties} aria-hidden="true"><PokerChips amount={payoutAmount} /></div>}
      {levelToast && <div className="ps-level-toast">{levelToast}</div>}
    </div>
    <aside className="ps-side-panel"><div className="ps-tabs"><button className={panel === "history" ? "selected" : ""} onClick={() => setPanel("history")}>Histórico</button><button className={panel === "chat" ? "selected" : ""} onClick={() => setPanel("chat")}>Conversa <i>{view.messages.length}</i></button></div>
      {panel === "history" ? <div className="ps-history" ref={historyRef}>{poker.results.map((result, i) => <div className="ps-result" key={i}><strong>Pote {i + 1} · {money(result.amount)}</strong><span>{result.winners.map((winner) => playerNames[winner]).join(" e ")}</span></div>)}{view.log.map((line, i) => <div className="ps-history-line" key={`${i}-${line}`}><i />{line}</div>)}</div> : <div className="ps-chat"><div className="ps-chat-messages">{view.messages.map((message, i) => <div key={`${message.at}-${i}`} className={message.reaction ? "reaction" : ""}><b>{message.name}</b><span>{message.text}</span></div>)}</div><div className="ps-reactions">{REACTION_EMOJI.map((reaction) => <button type="button" key={reaction} onClick={() => onReact(reaction)}>{reaction}</button>)}</div><form onSubmit={handleChat}><input aria-label="Mensagem para a mesa" maxLength={160} value={chat} onChange={(event) => onChatChange(event.target.value)} placeholder="Converse com a mesa…"/><button disabled={!chat.trim()}>Enviar</button></form></div>}
    </aside></section>
    <PokerActions active={active} call={call} stack={self?.chips ?? 0} streetBet={self?.streetBet ?? 0} currentBet={poker.currentBet} pot={poker.pot} minRaiseTo={poker.minRaiseTo} bigBlind={poker.bigBlind} canRaise={poker.canRaise} phase={poker.phase} onAction={onAction} />
  </main>;
}
