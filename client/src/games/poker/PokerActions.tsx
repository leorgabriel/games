import { useEffect, useMemo, useState } from "react";
import type { PokerAction } from "../../../../shared/protocol";
import { money } from "./PokerChips";

export function PokerActions({ active, call, stack, streetBet, currentBet, pot, minRaiseTo, bigBlind, canRaise, phase, onAction }: {
  active: boolean; call: number; stack: number; streetBet: number; currentBet: number; pot: number; minRaiseTo: number; bigBlind: number;
  canRaise: boolean; phase: string; onAction: (action: PokerAction) => void;
}) {
  const maxTo = streetBet + stack;
  const minTo = Math.min(maxTo, minRaiseTo);
  const [raiseTo, setRaiseTo] = useState(minTo);
  const [preAction, setPreAction] = useState("");
  useEffect(() => { setRaiseTo(minTo); }, [minTo, phase, active]);
  useEffect(() => {
    if (active && preAction) {
      const selection = preAction; setPreAction("");
      if (selection === "fold-check") onAction({ type: call ? "fold" : "check" });
      else if (selection === "check-call") onAction({ type: call ? "call" : "check" });
      else if (selection === "call-any") { if (call) onAction({ type: "call" }); }
    }
  }, [active]);
  const clamp = (value: number) => Math.min(maxTo, Math.max(minTo, Number.isFinite(value) ? Math.floor(value) : minTo));
  const setTarget = (value: number) => setRaiseTo(clamp(value));
  const callSize = Math.min(call, stack);
  const toCallLabel = call ? `Pagar ${money(callSize)}` : "Passar";
  const raiseLabel = raiseTo >= maxTo ? `All-in ${money(stack)}` : currentBet ? `Aumentar para ${money(raiseTo)}` : `Apostar ${money(raiseTo)}`;
  const presets = useMemo(() => {
    const halfPot = Math.max(minTo, currentBet + Math.ceil((pot + call) * .5));
    const threeQuarter = Math.max(minTo, currentBet + Math.ceil((pot + call) * .75));
    const fullPot = Math.max(minTo, currentBet + pot + call);
    return phase === "preflop"
      ? [{ name: "2,5×", value: bigBlind * 2.5 }, { name: "3×", value: bigBlind * 3 }, { name: "4×", value: bigBlind * 4 }, { name: "Pote", value: fullPot }]
      : [{ name: "½", value: halfPot }, { name: "¾", value: threeQuarter }, { name: "Pote", value: fullPot }];
  }, [phase, bigBlind, pot, call, currentBet, minTo]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((event.target as HTMLElement)?.tagName)) return;
      if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); setRaiseTo((value) => clamp(value + (event.key === "ArrowUp" ? bigBlind : -bigBlind))); return; }
      if (!active || event.repeat) return;
      const key = event.key.toLowerCase();
      if (key === "f") onAction({ type: "fold" });
      if (key === "c") onAction({ type: call ? "call" : "check" });
      if (key === "r" && canRaise) onAction(raiseTo >= maxTo ? { type: "allin" } : { type: "raise", amount: clamp(raiseTo) });
      if (key === "a" && stack > 0) onAction({ type: "allin" });
      if (key === "enter") onAction(raiseTo >= maxTo ? { type: "allin" } : canRaise ? { type: "raise", amount: clamp(raiseTo) } : { type: call ? "call" : "check" });
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [active, call, canRaise, raiseTo, maxTo, stack, bigBlind]);

  return <section className="ps-action-dock" aria-label="Ações de pôquer">
    {!active && <div className="ps-preactions"><span>PRÉ-AÇÃO</span>{[["fold-check", "Desistir / Passar"], ["check-call", "Passar / Pagar qualquer"], ["call-any", "Pagar qualquer"]].map(([key, label]) => <label key={key}><input type="checkbox" checked={preAction === key} onChange={(event) => setPreAction(event.target.checked ? key : "")}/>{label}</label>)}</div>}
    <div className="ps-actions-content"><div className="ps-action-context"><span className={active ? "turn" : ""}><i />{active ? "Sua vez de agir" : "Aguardando a mesa"}</span><small>Atalhos: F desistir · C passar/pagar · R aumentar · A all-in · ↑↓ valor</small></div>
      <div className="ps-action-controls">
        <button className="ps-button fold" disabled={!active} onClick={() => onAction({ type: "fold" })}>Desistir</button>
        <button className="ps-button call" disabled={!active} onClick={() => onAction({ type: call ? "call" : "check" })}>{toCallLabel}</button>
        <div className="ps-raise-control">
          <div className="ps-presets"><button disabled={!active || !canRaise} onClick={() => setTarget(minTo)}>Mín</button>{presets.map((preset) => <button key={preset.name} disabled={!active || !canRaise} onClick={() => setTarget(preset.value)}>{preset.name}</button>)}<button disabled={!active || !canRaise} onClick={() => setTarget(maxTo)}>Máx</button></div>
          <div className="ps-slider-row"><button aria-label="Diminuir uma big blind" disabled={!active || !canRaise} onClick={() => setTarget(raiseTo - bigBlind)}>−</button><input aria-label="Valor de aposta ou aumento" type="number" min={minTo} max={maxTo} step={1} value={raiseTo} disabled={!active || !canRaise} onChange={(event) => setRaiseTo(Number(event.target.value))} onBlur={() => setRaiseTo(clamp(raiseTo))}/><input aria-label="Ajustar aposta ou aumento" type="range" min={minTo} max={maxTo} step={1} value={Math.max(minTo, Math.min(raiseTo, maxTo))} disabled={!active || !canRaise || maxTo <= minTo} onChange={(event) => setRaiseTo(Number(event.target.value))}/><button aria-label="Aumentar uma big blind" disabled={!active || !canRaise} onClick={() => setTarget(raiseTo + bigBlind)}>+</button></div>
          <button className="ps-button raise" disabled={!active || !canRaise || stack <= 0} onClick={() => onAction(raiseTo >= maxTo ? { type: "allin" } : { type: "raise", amount: clamp(raiseTo) })}>{raiseLabel}</button>
        </div>
      </div>
    </div>
  </section>;
}
