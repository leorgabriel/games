import { Card, Variant, deck, shuffle, strength } from "./cards.js";
import { MAO_ESPECIAL_NO_PONTO_N, MINEIRO_STAKES } from "./rules.mineiro.js";
import type { Player } from "../../../shared/player.js";
import type { PokerSettings } from "../../poker/engine/poker.js";
import type { BlackjackSettings } from "../../blackjack/engine/blackjack.js";

export type Team = 0 | 1;
export type Phase =
  | "lobby" | "special" | "playing" | "bet" | "handOver" | "finished"
  | "preflop" | "flop" | "turn" | "river" | "showdown";
export type { Player };
export type Rules = {
  covered: boolean;
  iron: boolean;
  allTie: "none" | "leader";
  response: "team" | "turn";
  blockChat: boolean;
  partnerHand: boolean;
  training: boolean;
  maoEspecialNoPontoN: number;
};
export type Config = {
  gameType?: "truco" | "poker" | "blackjack" | "cacheta";
  variant: Variant;
  seats: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  target: number;
  turnSeconds: 0 | 30 | 60;
  rules: Rules;
  poker?: PokerSettings;
  blackjack?: BlackjackSettings;
};
export type Played = { seat: number; card: Card; covered: boolean };
export type Trick = {
  plays: Played[];
  winner: Team | null;
  winningSeat: number | null;
};
export type Bet = { proposed: number; proposer: Team; prior: number };
export type BetAnnouncement = {
  id: number;
  type: "requested" | "accepted" | "ran" | "raised";
  text: string;
  team: Team;
};
export type Game = {
  config: Config;
  players: (Player | null)[];
  phase: Phase;
  scores: [number, number];
  handNumber: number;
  leader: number;
  turn: number;
  hands: Card[][];
  vira?: Card;
  tricks: Trick[];
  current: Played[];
  stake: number;
  bet?: Bet;
  announcementId: number;
  announcement?: BetAnnouncement;
  lastRaiseTeam?: Team;
  specialTeam?: Team;
  iron: boolean;
  log: string[];
  winner?: Team;
  deadline?: number;
};

export const defaultRules = (variant: Variant): Rules => ({
  covered: true,
  iron: true,
  allTie: "none",
  response: "team",
  blockChat: true,
  partnerHand: true,
  training: false,
  maoEspecialNoPontoN: variant === "mineiro" ? MAO_ESPECIAL_NO_PONTO_N : 11,
});
export const stakes = (g: Game): number[] =>
  g.config.variant === "mineiro" ? [...MINEIRO_STAKES] : [1, 3, 6, 9, 12];
export const teamOf = (seat: number): Team => (seat % 2) as Team;
export const playerAt = (g: Game, seat: number): Player => {
  const player = g.players[seat];
  if (!player) throw new Error("Assento vazio");
  return player;
};
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const note = (g: Game, message: string) => {
  g.log.push(message);
  if (g.log.length > 30) g.log.shift();
};
const announce = (g: Game, event: Omit<BetAnnouncement, "id">) => {
  g.announcement = { ...event, id: ++g.announcementId };
};
export function createGame(config: Config): Game {
  assert(
    config.gameType === "cacheta"
      ? Number.isInteger(config.seats) && config.seats >= 2 && config.seats <= 5
      : config.gameType === "blackjack"
      ? Number.isInteger(config.seats) && config.seats >= 1 && config.seats <= 7
      : config.gameType === "poker"
      ? Number.isInteger(config.seats) && config.seats >= 2 && config.seats <= 9
      : [2, 4, 6].includes(config.seats),
    "Formato inválido",
  );
  assert(
    Number.isInteger(config.target) &&
      config.target >= 6 &&
      config.target <= 99,
    "Pontuação inválida",
  );
  return {
    config,
    players: Array(config.seats).fill(null),
    phase: "lobby",
    scores: [0, 0],
    handNumber: 0,
    leader: 0,
    turn: 0,
    hands: Array.from({ length: config.seats }, () => []),
    tricks: [],
    current: [],
    stake: 0,
    announcementId: 0,
    iron: false,
    log: [],
  };
}
export function startHand(g: Game, random: () => number = Math.random): void {
  assert(
    g.phase === "lobby" || g.phase === "handOver",
    "Mão não pode começar agora",
  );
  const occupied = g.players.filter(Boolean).length;
  assert(occupied >= 2, "O truco precisa de pelo menos dois jogadores");
  assert(new Set(g.players.flatMap((player, seat) => player ? [teamOf(seat)] : [])).size === 2, "O truco precisa de jogadores nos dois times");
  const cards = shuffle(deck(), random);
  g.hands = Array.from({ length: g.config.seats }, (_, i) =>
    cards.slice(i * 3, i * 3 + 3),
  );
  g.vira =
    g.config.variant === "paulista" ? cards[g.config.seats * 3] : undefined;
  g.handNumber++;
  g.leader = (g.handNumber - 1) % g.config.seats;
  g.turn = g.leader;
  g.current = [];
  g.tricks = [];
  g.bet = undefined;
  g.lastRaiseTeam = undefined;
  g.winner = undefined;
  g.stake = stakes(g)[0];
  const n = g.config.rules.maoEspecialNoPontoN;
  const at = g.scores.map((score) => score === n);
  g.iron = g.config.rules.iron && at[0] && at[1];
  g.specialTeam = !g.iron && at[0] !== at[1] ? (at[0] ? 0 : 1) : undefined;
  g.phase = g.specialTeam !== undefined ? "special" : "playing";
  if (g.iron) g.stake = g.config.target;
  note(
    g,
    `Mão ${g.handNumber} iniciada${g.iron ? " · mão de ferro" : g.specialTeam !== undefined ? " · mão especial" : ""}.`,
  );
}
export function decideSpecial(g: Game, seat: number, play: boolean): void {
  assert(
    g.phase === "special" && teamOf(seat) === g.specialTeam,
    "Decisão especial inválida",
  );
  playerAt(g, seat);
  if (!play) {
    finishHand(g, (1 - g.specialTeam!) as Team, stakes(g)[0]);
    return;
  }
  g.stake = stakes(g)[1];
  g.phase = "playing";
  note(g, `${playerAt(g, seat).name} aceitou a mão especial.`);
}
export function requestBet(g: Game, seat: number): void {
  assert(g.phase === "playing" && g.turn === seat, "Não é sua vez");
  assert(
    !g.iron && g.specialTeam === undefined,
    "Truco indisponível nesta mão",
  );
  assert(teamOf(seat) !== g.lastRaiseTeam, "Seu time fez o último aumento");
  playerAt(g, seat);
  const ladder = stakes(g);
  const next = ladder.indexOf(g.stake) + 1;
  assert(next < ladder.length, "Aposta máxima");
  g.bet = { proposed: ladder[next], prior: g.stake, proposer: teamOf(seat) };
  g.lastRaiseTeam = teamOf(seat);
  g.phase = "bet";
  const name = playerAt(g, seat).name;
  const wager = betName(g, ladder[next]);
  note(g, `${name} pediu ${wager}!`);
  announce(g, {
    type: "requested",
    text: `${name} pediu ${wager}!`,
    team: teamOf(seat),
  });
}
export function betName(g: Game, value: number): string {
  const index = stakes(g).indexOf(value);
  return g.config.variant === "mineiro"
    ? ["Mão", "Truco", "Seis", "Doze"][index]
    : ["Mão", "Truco", "Seis", "Nove", "Doze"][index];
}
export function respondBet(
  g: Game,
  seat: number,
  choice: "accept" | "run" | "raise",
): void {
  assert(g.phase === "bet" && g.bet, "Sem aposta pendente");
  playerAt(g, seat);
  assert(teamOf(seat) !== g.bet.proposer, "Seu time fez a aposta");
  if (g.config.rules.response === "turn") {
    const responder = (g.turn + 1) % g.config.seats;
    assert(seat === responder, "Só o próximo jogador responde");
  }
  const bet = g.bet;
  if (choice === "run") {
    const responderTeam = teamOf(seat);
    const wager = betName(g, bet.proposed);
    const text = `Time ${responderTeam === 0 ? "Azul" : "Vermelho"} correu do ${wager}!`;
    note(g, text);
    announce(g, { type: "ran", text, team: responderTeam });
    finishHand(g, bet.proposer, bet.prior);
    return;
  }
  if (choice === "accept") {
    g.stake = bet.proposed;
    g.bet = undefined;
    g.phase = "playing";
    const wager = betName(g, bet.proposed);
    const text = `${playerAt(g, seat).name} aceitou ${wager}!`;
    note(g, text);
    announce(g, { type: "accepted", text, team: teamOf(seat) });
    return;
  }
  const ladder = stakes(g);
  const next = ladder.indexOf(bet.proposed) + 1;
  assert(next < ladder.length, "Aposta máxima");
  g.stake = bet.proposed;
  g.bet = {
    proposed: ladder[next],
    prior: bet.proposed,
    proposer: teamOf(seat),
  };
  g.lastRaiseTeam = teamOf(seat);
  const text = `${playerAt(g, seat).name} aumentou para ${betName(g, ladder[next])}!`;
  note(g, text);
  announce(g, { type: "raised", text, team: teamOf(seat) });
}
export function playCard(
  g: Game,
  seat: number,
  cardId: string,
  covered = false,
): void {
  assert(g.phase === "playing" && g.turn === seat, "Não é sua vez");
  playerAt(g, seat);
  assert(
    !covered || (g.config.rules.covered && g.tricks.length > 0) || g.iron,
    "Carta encoberta indisponível",
  );
  const hand = g.hands[seat];
  const index = hand.findIndex((card) => card.id === cardId);
  assert(index >= 0, "Carta não pertence ao jogador");
  const [card] = hand.splice(index, 1);
  g.current.push({ seat, card, covered: covered || g.iron });
  note(
    g,
    `${playerAt(g, seat).name} jogou ${covered || g.iron ? "uma carta encoberta" : `${card.rank} de ${card.suit}`}.`,
  );
  if (g.current.length < g.config.seats) {
    g.turn = (seat + 1) % g.config.seats;
    return;
  }
  const max = Math.max(
    ...g.current.map((play) => strength(play.card, g.config.variant, g.vira)),
  );
  const best = g.current.filter(
    (play) => strength(play.card, g.config.variant, g.vira) === max,
  );
  const teams = new Set(best.map((play) => teamOf(play.seat)));
  const winner = teams.size > 1 ? null : teamOf(best[0].seat);
  const winningSeat = winner === null ? null : best[0].seat;
  g.tricks.push({ plays: [...g.current], winner, winningSeat });
  g.current = [];
  note(
    g,
    `Rodada ${g.tricks.length}: ${winner === null ? "empate" : `Time ${winner === 0 ? "Azul" : "Vermelho"} venceu`}.`,
  );
  const handWinner = resolveHand(g.tricks.map((t) => t.winner));
  if (handWinner !== undefined) {
    if (handWinner === null) {
      if (g.config.rules.allTie === "leader")
        finishHand(g, teamOf(g.leader), g.stake);
      else {
        g.phase = "handOver";
        note(g, "Mão anulada: ninguém pontuou.");
      }
    } else finishHand(g, handWinner, g.stake);
    return;
  }
  g.turn = winningSeat ?? g.leader;
  g.leader = g.turn;
}
export function resolveHand(results: (Team | null)[]): Team | null | undefined {
  const wins = results.filter((x): x is Team => x !== null);
  if (results.length >= 2 && wins.length === 1) return wins[0];
  if (wins.filter((x) => x === 0).length >= 2) return 0;
  if (wins.filter((x) => x === 1).length >= 2) return 1;
  if (results.length < 3) return undefined;
  return wins[0] ?? null;
}
export function finishHand(g: Game, team: Team, points: number): void {
  if (!g.config.rules.training) g.scores[team] += points;
  note(
    g,
    `Time ${team === 0 ? "Azul" : "Vermelho"} ganhou ${points} ponto${points === 1 ? "" : "s"}.`,
  );
  if (!g.config.rules.training && g.scores[team] >= g.config.target) {
    g.phase = "finished";
    g.winner = team;
  } else g.phase = "handOver";
  g.bet = undefined;
}
