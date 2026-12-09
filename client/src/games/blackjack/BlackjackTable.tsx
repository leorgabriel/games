import { useEffect, useRef, useState } from "react";
import { REACTION_EMOJI } from "../../../../shared/reactions";
import type { View, BlackjackAction } from "../../../../shared/protocol";
import { blackjackValue } from "../../../../games/blackjack/engine/blackjack-value";
import { PokerCard } from "../poker/PokerCard";
import { PokerChips } from "../poker/PokerChips";
import { AnimationQueue } from "../poker/animationQueue";
import "../poker/poker.css";
import "./blackjack.css";

const money = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const coordinates: Record<number, [number, number][]> = {
  1: [[50, 77]], 2: [[50, 77], [19, 58]], 3: [[50, 77], [19, 62], [81, 62]],
  4: [[50, 78], [22, 72], [18, 46], [82, 46]],
  5: [[50, 78], [26, 73], [12, 56], [18, 38], [82, 52]],
  6: [[50, 78], [28, 73], [13, 61], [13, 39], [87, 39], [87, 61]],
  7: [[50, 78], [30, 73], [14, 62], [14, 40], [86, 40], [86, 62], [70, 73]],
};
const phaseLabel = { betting: "FAÇAM SUAS APOSTAS", insurance: "SEGURO", acting: "JOGADORES", settled: "RESULTADO" };
function flyChip(stage: HTMLElement | null, from: Element | null, to: Element | null, reduced: boolean) {
  if (!stage || !from || !to) return;
  const surface = stage.getBoundingClientRect(); const start = from.getBoundingClientRect(); const finish = to.getBoundingClientRect();
  const x = start.left + start.width / 2 - surface.left; const y = start.top + start.height / 2 - surface.top;
  const dx = finish.left + finish.width / 2 - surface.left - x; const dy = finish.top + finish.height / 2 - surface.top - y;
  const chip = document.createElement("span"); chip.className = "bj-flying-chip"; chip.style.left = `${x}px`; chip.style.top = `${y}px`; stage.append(chip);
  chip.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: "translate(0,0) scale(1)", opacity: 1 }, { transform: `translate(${dx}px,${dy}px) scale(.6)`, opacity: .2 }], { duration: reduced ? 100 : 520, easing: "cubic-bezier(.2,.7,.2,1)" }).finished.then(() => chip.remove(), () => chip.remove());
}
type Props = { view: View; onAction: (action: BlackjackAction) => void; onLeave: () => void; chat: string; onChatChange: (text: string) => void; onChat: (text: string) => void; onReact: (text: string) => void };

export function BlackjackTable({ view, onAction, onLeave, chat, onChatChange, onChat, onReact }: Props) {
  const game = view.blackjack!; const me = view.mySeat ?? -1; const seat = me >= 0 ? game.seats[me] : undefined;
  const config = view.config.blackjack!;
  const [bet, setBet] = useState(config.minBet);
  const [clock, setClock] = useState(Date.now());
  const [panel, setPanel] = useState<"history" | "chat">("history");
  const [notice, setNotice] = useState("");
  const queue = useRef<AnimationQueue | null>(null);
  const lastAction = useRef(game.actionId);
  const lastPhase = useRef(game.phase);
  const history = useRef<HTMLDivElement>(null);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => { const interval = window.setInterval(() => setClock(Date.now()), 200); return () => clearInterval(interval); }, []);
  useEffect(() => { queue.current = new AnimationQueue((event) => { setNotice(event.text ?? ""); window.setTimeout(() => setNotice(""), reduced ? 400 : 1200); }, reduced); return () => queue.current?.clear(); }, [reduced]);
  useEffect(() => {
    const stage = document.querySelector<HTMLElement>(".bj-felt");
    if (game.actionId !== lastAction.current && game.lastEvent) {
      lastAction.current = game.actionId;
      queue.current?.enqueue({ id: `bj-${game.actionId}`, kind: game.lastEvent.type, text: game.lastEvent.text, duration: 650 });
      if (game.lastEvent.type === "bet" && game.lastEvent.seat !== undefined) {
        const node = stage?.querySelector(`[data-bj-seat="${game.lastEvent.seat}"]`) ?? null;
        flyChip(stage, node, node?.querySelector(".bj-hand-meta") ?? null, reduced);
      }
    }
    if (game.phase === "settled" && lastPhase.current !== "settled") game.seats.forEach((s, index) => {
      if (s.hands.some((hand) => (hand.returned ?? 0) > 0)) flyChip(stage, stage?.querySelector(".bj-dealer") ?? null, stage?.querySelector(`[data-bj-seat="${index}"]`) ?? null, reduced);
    });
    lastPhase.current = game.phase;
  }, [game.actionId, game.phase, reduced]);
  useEffect(() => { if (panel === "history" && history.current) history.current.scrollTop = history.current.scrollHeight; }, [view.log, panel]);
  useEffect(() => setBet(config.minBet), [config.minBet, game.handNumber]);
  const remaining = Math.max(0, Math.ceil((game.deadline - clock) / 1000));
  const clamp = (n: number) => Math.min(config.maxBet, seat?.chips ?? 0, Math.max(config.minBet, Number.isFinite(n) ? Math.floor(n) : config.minBet));
  const canBet = game.phase === "betting" && !!seat && !seat.responded && seat.chips >= config.minBet;
  const canRebuy = game.phase === "betting" && !!seat && seat.chips < config.minBet && !seat.responded;
  const myAction = game.phase === "acting" && game.turn === me;
  const insurance = game.phase === "insurance" && game.turn === me;
  const [xCoords] = [coordinates[view.config.seats] ?? coordinates[7]];
  return <main className="bj-page">
    <header className="bj-header"><div><small>BLACKJACK · FICHAS VIRTUAIS</small><h1>Mesa de blackjack</h1></div><button className="bj-leave" onClick={onLeave}>Sair da sala</button><div className="bj-stats"><span>RODADA <b>{game.handNumber}</b></span><span>APOSTAS <b>{money(config.minBet)}–{money(config.maxBet)}</b></span><span>SUA PILHA <b>{money(seat?.chips ?? 0)}</b></span><span>TEMPO <b className={remaining <= 15 ? "urgent" : ""}>{game.phase === "settled" ? "—" : `${remaining}s`}</b></span></div></header>
    <div className="bj-layout"><section className="bj-felt" aria-label="Mesa de blackjack"><div className="bj-felt-rim"/><div className="bj-dealer"><span className="bj-dealer-avatar">D</span><strong>DEALER</strong><div className="bj-dealer-cards">{game.dealer.map((card, index) => <div key={card?.id ?? `hidden-${index}`} className="bj-dealt-card">{card ? <PokerCard card={card} compact /> : <PokerCard back compact />}</div>)}</div><span>{game.dealer.length ? game.dealer[1] ? blackjackValue(game.dealer.filter((card): card is NonNullable<typeof card> => !!card)).total : "?" : ""}</span></div>
      <div className="bj-center"><span>{phaseLabel[game.phase]}</span><strong>BLACKJACK PAGA 3:2</strong><small>DEALER PARA NO 17 · SEGURO 2:1</small></div>
      {view.players.map((player, index) => { if (!player) return null; const [x, y] = xCoords[(index - Math.max(0, me) + view.config.seats) % view.config.seats]; const s = game.seats[index]; const active = game.turn === index; return <div key={index} data-bj-seat={index} className={`bj-seat ${active ? "active" : ""} ${index === me ? "human" : ""}`} style={{ left: `${x}%`, top: `${y}%` }}><div className="bj-seat-name"><i>{player.name.slice(0, 1).toUpperCase()}</i><div><strong>{player.name}{index === me ? " · você" : ""}</strong><span><PokerChips amount={s.chips} small />{money(s.chips)}</span></div></div><div className="bj-hands">{s.hands.map((hand, h) => <div className={`bj-hand ${hand.status} ${active && game.handIndex === h ? "selected" : ""} ${hand.result ?? ""}`} key={h}><div className="bj-hand-cards">{hand.cards.map((card) => <div key={card.id} className="bj-dealt-card"><PokerCard card={card} compact /></div>)}</div><div className="bj-hand-meta"><PokerChips amount={hand.bet} small />{money(hand.bet)} · {blackjackValue(hand.cards).total}{hand.result ? ` · ${hand.result === "blackjack" ? "Blackjack!" : hand.result === "push" ? "Empate" : hand.result === "win" ? "Venceu" : hand.result === "lose" ? "Perdeu" : "Rendição"}` : hand.status === "bust" ? " · Estourou" : hand.status === "blackjack" ? " · Blackjack!" : ""}</div></div>)}</div>{s.insurance > 0 && <small>Seguro {money(s.insurance)}</small>}{game.phase === "betting" && s.responded && !s.hands.length && <small>Fora desta rodada</small>}</div>; })}
      {notice && <div className="bj-notice" key={game.actionId}>{notice}</div>}
    </section><aside className="bj-side"><div className="bj-tabs"><button className={panel === "history" ? "selected" : ""} onClick={() => setPanel("history")}>Histórico</button><button className={panel === "chat" ? "selected" : ""} onClick={() => setPanel("chat")}>Conversa</button></div>{panel === "history" ? <div className="bj-history" ref={history}>{view.log.map((line, i) => <div key={`${i}-${line}`}>{line}</div>)}</div> : <div className="bj-chat"><div className="bj-messages">{view.messages.map((m, i) => <div key={`${m.at}-${i}`}><strong>{m.name}</strong> {m.text}</div>)}</div><div className="bj-reactions">{REACTION_EMOJI.map((reaction) => <button key={reaction} onClick={() => onReact(reaction)}>{reaction}</button>)}</div><form onSubmit={(event) => { event.preventDefault(); if (chat.trim()) onChat(chat.trim()); }}><input aria-label="Conversa" value={chat} onChange={(event) => onChatChange(event.target.value)} maxLength={160} placeholder="Mensagem…"/><button disabled={!chat.trim()}>Enviar</button></form></div>}</aside></div>
    <section className="bj-actions">{game.phase === "betting" ? <><div className="bj-action-caption"><strong>{seat?.responded ? "Aposta confirmada" : canRebuy ? "Recarregue para jogar" : "Sua aposta"}</strong><span>Arraste o valor ou escolha fichas.</span></div><div className="bj-bet-controls"><div className="bj-chip-options">{[1, 5, 25, 100, 500].map((n) => <button key={n} disabled={!canBet} onClick={() => setBet(clamp(bet + n))}>+{n}</button>)}</div><input type="number" aria-label="Valor da aposta" min={config.minBet} max={Math.min(config.maxBet, seat?.chips ?? 0)} value={bet} disabled={!canBet} onChange={(event) => setBet(Number(event.target.value))} onBlur={() => setBet(clamp(bet))}/><button className="bj-primary" disabled={!canBet} onClick={() => onAction({ type: "bet", amount: clamp(bet) })}>Apostar {money(clamp(bet))}</button><button disabled={!canBet} onClick={() => onAction({ type: "skip" })}>Não jogar</button>{canRebuy && <button className="bj-primary" onClick={() => onAction({ type: "rebuy" })}>Recarregar {money(config.startingStack)}</button>}</div></> : insurance ? <><div className="bj-action-caption"><strong>Seguro?</strong><span>Até metade da aposta; paga 2:1 se o dealer tiver blackjack.</span></div><div className="bj-main-buttons"><button className="bj-primary" disabled={seat!.chips < seat!.hands[0].bet / 2} onClick={() => onAction({ type: "insurance", take: true })}>Aceitar · {money(seat!.hands[0].bet / 2)}</button><button onClick={() => onAction({ type: "insurance", take: false })}>Recusar</button></div></> : game.phase === "acting" ? <><div className="bj-action-caption"><strong>{myAction ? `Sua vez · mão ${game.handIndex + 1}` : `Vez de ${view.players[game.turn]?.name ?? "outro jogador"}`}</strong><span>O dealer revela a carta após todos jogarem.</span></div><div className="bj-main-buttons"><button className="bj-primary" disabled={!myAction || !game.options.hit} onClick={() => onAction({ type: "hit" })}>Pedir carta</button><button className="bj-primary stand" disabled={!myAction || !game.options.stand} onClick={() => onAction({ type: "stand" })}>Parar</button><button disabled={!myAction || !game.options.double} onClick={() => onAction({ type: "double" })}>Dobrar</button><button disabled={!myAction || !game.options.split} onClick={() => onAction({ type: "split" })}>Dividir</button><button disabled={!myAction || !game.options.surrender} onClick={() => onAction({ type: "surrender" })}>Render-se</button></div></> : <div className="bj-action-caption"><strong>Rodada encerrada</strong><span>Nova rodada em instantes.</span></div>}</section>
  </main>;
}
