import {
  Game,
  decideSpecial,
  playCard,
  requestBet,
  respondBet,
  startHand,
  stakes,
  teamOf,
} from "../engine/game.js";
import { strength } from "../engine/cards.js";

export function botStep(g: Game, seat: number): boolean {
  const hand = g.hands[seat];
  const power = hand.reduce(
    (sum, card) => sum + strength(card, g.config.variant, g.vira),
    0,
  );
  if (g.phase === "special" && g.specialTeam === teamOf(seat)) {
    decideSpecial(g, seat, power > hand.length * 6 || Math.random() < 0.35);
    return true;
  }
  if (g.phase === "bet" && g.bet && teamOf(seat) !== g.bet.proposer) {
    const choice =
      power > hand.length * 12 &&
      stakes(g).indexOf(g.bet.proposed) < stakes(g).length - 1 &&
      Math.random() < 0.18
        ? "raise"
        : power < hand.length * 3 && Math.random() < 0.75
          ? "run"
          : "accept";
    respondBet(g, seat, choice);
    return true;
  }
  if (g.phase === "playing" && g.turn === seat) {
    if (
      !g.iron &&
      g.specialTeam === undefined &&
      g.lastRaiseTeam !== teamOf(seat) &&
      stakes(g).indexOf(g.stake) < stakes(g).length - 1 &&
      (power > hand.length * 11 ? Math.random() < 0.18 : Math.random() < 0.025)
    ) {
      requestBet(g, seat);
      return true;
    }
    const ordered = [...hand].sort(
      (a, b) =>
        strength(a, g.config.variant, g.vira) -
        strength(b, g.config.variant, g.vira),
    );
    const card =
      g.current.length && Math.random() < 0.35 ? ordered.at(-1)! : ordered[0];
    playCard(g, seat, card.id, false);
    return true;
  }
  return false;
}

export function simulateGame(g: Game, maxSteps = 10000): void {
  if (g.phase === "lobby") startHand(g);
  for (let steps = 0; steps < maxSteps && g.phase !== "finished"; steps++) {
    if (g.phase === "handOver") {
      startHand(g);
      continue;
    }
    let seat =
      g.phase === "special"
        ? g.players.findIndex((p, i) => p && teamOf(i) === g.specialTeam)
        : g.phase === "bet"
          ? g.players.findIndex((p, i) => p && teamOf(i) !== g.bet!.proposer)
          : g.turn;
    if (seat < 0 || !botStep(g, seat))
      throw new Error(`Simulação travou em ${g.phase}`);
  }
  if (g.phase !== "finished" && !g.config.rules.training)
    throw new Error("Simulação excedeu limite");
}
