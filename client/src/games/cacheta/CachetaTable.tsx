import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { CachetaAction, CachetaCard } from "../../../../games/cacheta/engine/cacheta";
import type { View } from "../../../../shared/protocol";
import { PokerCard } from "../poker/PokerCard";
import "../poker/poker.css";
import "./cacheta.css";

const rank = (value: number) => ({ 11: "J", 12: "Q", 13: "K", 14: "A" } as Record<number, string>)[value] ?? String(value);
const suit = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" };
const label = (card: CachetaCard) => `${rank(card.rank)}${suit[card.suit]}`;
const seatPositions: Record<number, [number, number][]> = {
  2: [[50, 13], [50, 80]],
  3: [[25, 24], [75, 24], [50, 80]],
  4: [[23, 24], [50, 12], [77, 24], [50, 82]],
  5: [[19, 28], [39, 12], [61, 12], [81, 28], [50, 82]],
};
export function CachetaTable({ view, chat, onAction, onRematch, onLeave, onChatChange, onChat }: {
  view: View;
  chat: string;
  onAction: (action: CachetaAction) => void;
  onRematch: () => void;
  onLeave: () => void;
  onChatChange: (value: string) => void;
  onChat: (message: string) => void;
}) {
  const game = view.cacheta!;
  const reducedMotion = useReducedMotion();
  const [order, setOrder] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"history" | "chat">("history");
  const [dragged, setDragged] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setOrder([]); setSelected(null); }, [view.handNumber]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [view.log.length, view.messages.length, tab]);
  useEffect(() => {
    setOrder((prior) => {
      const ids = game.hand.map((card) => card.id);
      return [...prior.filter((id) => ids.includes(id)), ...ids.filter((id) => !prior.includes(id))];
    });
    if (selected && !game.hand.some((card) => card.id === selected)) setSelected(null);
  }, [game.hand, selected]);
  const cards = useMemo(() => order.map((id) => game.hand.find((card) => card.id === id)).filter((card): card is CachetaCard => !!card), [order, game.hand]);
  const move = (from: string, to: string) => setOrder((prior) => {
    const next = [...prior];
    const fromIndex = next.indexOf(from), toIndex = next.indexOf(to);
    if (fromIndex < 0 || toIndex < 0) return prior;
    next.splice(fromIndex, 1); next.splice(toIndex, 0, from);
    return next;
  });
  const moveSelected = (direction: -1 | 1) => {
    if (!selected) return;
    const index = order.indexOf(selected), target = order[index + direction];
    if (target) move(selected, target);
  };
  const active = view.phase === "playing" && game.turn === view.mySeat;
  const participants = view.players.flatMap((player, seat) => player ? [{ player, seat }] : []);
  const rotated = view.mySeat === null ? participants : [...participants.filter((p) => p.seat !== view.mySeat), ...participants.filter((p) => p.seat === view.mySeat)];
  const positions = seatPositions[Math.min(5, Math.max(2, rotated.length))];
  const wildcardRank = game.vira.rank === 14 ? 2 : game.vira.rank + 1;
  const wildcardColor = game.vira.suit === "hearts" || game.vira.suit === "diamonds" ? "vermelhos" : "pretos";
  return <main className="ct-page">
    <header className="ct-header">
      <div><small>JOGO DE CARTAS · CACHETA</small><h1>Mesa de Cacheta</h1></div>
      <div className="ct-header-right"><span>Sala <b>{view.code}</b></span><span>{participants.length} jogadores</span><button onClick={onLeave}>Sair da sala</button></div>
    </header>
    <div className="ct-play-area">
      <section className="ct-felt" aria-label="Mesa de Cacheta">
        <div className="ct-inner-line" />
        {rotated.map(({ player, seat }, index) => {
          const [x, y] = positions[index];
          return <div key={seat} className={`ct-seat ${seat === game.turn && view.phase === "playing" ? "active" : ""} ${seat === game.winner ? "winner" : ""} ${seat === view.mySeat ? "mine" : ""}`} style={{ left: `${x}%`, top: `${y}%` }}>
            <span className="ct-avatar">{player.name.charAt(0).toUpperCase()}</span>
            <span className="ct-seat-name"><b>{player.name}{seat === view.mySeat ? " · você" : ""}</b><small>{game.handCounts[seat]} cartas{player.bot ? " · bot" : ""}</small></span>
            {seat === game.turn && view.phase === "playing" && <em>NA VEZ</em>}
            {seat === game.winner && <em>VENCEU</em>}
          </div>;
        })}
        <div className="ct-center">
          <div className="ct-rule-note">FORME TRINCAS E SEQUÊNCIAS</div>
          <div className="ct-piles">
            <button className="ct-pile" disabled={!active || game.drawn || (!game.stockCount && game.discardCount <= 1)} onClick={() => onAction({ type: "draw", source: "stock" })}>
              <PokerCard back /><b>Monte</b><small>{game.stockCount} cartas</small>
            </button>
            <div className="ct-vira"><PokerCard card={game.vira} /><b>Vira</b><small>Curingas: {rank(wildcardRank)} {wildcardColor}</small></div>
            <button className="ct-pile" disabled={!active || game.drawn || !game.discard} onClick={() => onAction({ type: "draw", source: "discard" })}>
              <AnimatePresence mode="wait"><motion.div key={game.discard?.id ?? "empty"} initial={reducedMotion ? false : { opacity: 0, x: -28, y: 18, rotate: -9 }} animate={{ opacity: 1, x: 0, y: 0, rotate: 0 }} exit={reducedMotion ? {} : { opacity: 0, y: -12 }} transition={{ duration: reducedMotion ? 0 : .3 }}>{game.discard ? <PokerCard card={game.discard} /> : <div className="ct-empty-card" />}</motion.div></AnimatePresence><b>Descarte</b><small>{game.discard ? label(game.discard) : "Vazio"}</small>
            </button>
          </div>
          <AnimatePresence mode="wait">{game.lastEvent && <motion.div className="ct-event" key={game.lastEvent.id} initial={reducedMotion ? false : { opacity: 0, y: 10, scale: .95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reducedMotion ? {} : { opacity: 0, y: -10 }} transition={{ duration: reducedMotion ? 0 : .25 }}>{game.lastEvent.text}</motion.div>}</AnimatePresence>
        </div>
      </section>
      <aside className="ct-side">
        <div className="ct-tabs"><button className={tab === "history" ? "current" : ""} onClick={() => setTab("history")}>Histórico</button><button className={tab === "chat" ? "current" : ""} onClick={() => setTab("chat")}>Conversa {view.messages.length}</button></div>
        {tab === "history" ? <div className="ct-scroll" ref={scrollRef}>{view.log.map((line, i) => <p key={i}>{line}</p>)}</div> : <><div className="ct-scroll" ref={scrollRef}>{view.messages.map((message, i) => <p key={i}><b>{message.name}:</b> {message.text}</p>)}</div><form className="ct-chat-form" onSubmit={(event) => { event.preventDefault(); if (chat.trim()) onChat(chat.trim()); }}><input value={chat} maxLength={160} onChange={(event) => onChatChange(event.target.value)} placeholder="Mensagem" aria-label="Mensagem" /><button>Enviar</button></form></>}
      </aside>
    </div>
    <section className="ct-hand-panel">
      <div className="ct-hand-head"><div><small>SUA MÃO</small><strong>{active ? game.drawn ? game.knockableDiscardIds.length ? "Você pode bater! Selecione a carta que sobra" : "Escolha uma carta para descartar" : "Compre uma carta" : view.phase === "finished" ? "Partida encerrada" : "Aguarde sua vez"}</strong></div><span>{cards.length} cartas</span></div>
      <div className="ct-hand-row" aria-label="Suas cartas">{cards.map((card) => <motion.button layout key={card.id} type="button" draggable onDragStart={() => setDragged(card.id)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (dragged) move(dragged, card.id); setDragged(null); }} onClick={() => setSelected(card.id)} className={`ct-hand-card ${selected === card.id ? "selected" : ""} ${game.knockableDiscardIds.includes(card.id) ? "knockable" : ""} ${card.rank === wildcardRank && (card.suit === "hearts" || card.suit === "diamonds") === (wildcardColor === "vermelhos") ? "wild" : ""}`} aria-label={`${label(card)}${selected === card.id ? ", selecionada" : ""}${game.knockableDiscardIds.includes(card.id) ? ", permite bater" : ""}`}><PokerCard card={card} /></motion.button>)}</div>
      <div className="ct-actions"><span>Arraste as cartas para organizar, ou selecione e use as setas.</span><div className="ct-action-buttons"><button onClick={() => moveSelected(-1)} disabled={!selected} aria-label="Mover carta para esquerda">←</button><button onClick={() => moveSelected(1)} disabled={!selected} aria-label="Mover carta para direita">→</button><button className="discard" disabled={!active || !game.drawn || !selected} onClick={() => onAction({ type: "discard", cardId: selected! })}>Descartar</button><button className="knock" disabled={!active || !game.drawn || !selected || !game.knockableDiscardIds.includes(selected)} onClick={() => onAction({ type: "knock", cardId: selected! })}>Bater!</button></div></div>
      {view.phase === "finished" && <div className="ct-result"><strong>{game.winner === view.mySeat ? "Você venceu!" : `${view.players[game.winner ?? -1]?.name ?? "Jogador"} venceu!`}</strong><div className="ct-winning-groups">{game.winningGroups.map((group, i) => <div key={i}>{group.map((card) => <PokerCard key={card.id} card={card} compact />)}</div>)}</div>{view.host && <button onClick={onRematch}>Jogar outra partida</button>}</div>}
    </section>
  </main>;
}
