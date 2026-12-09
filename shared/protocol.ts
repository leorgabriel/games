import type { Card } from "../games/truco/engine/cards.js";
import type { BetAnnouncement, Config, Phase, Team } from "../games/truco/engine/game.js";
import type { Player } from "./player.js";
import type { PokerCard, PokerStreet } from "../games/poker/engine/poker.js";
import type { BlackjackAction, BlackjackCard, BlackjackPhase } from "../games/blackjack/engine/blackjack.js";
import type { CachetaAction, CachetaCard } from "../games/cacheta/engine/cacheta.js";

export type PublicPlayer = Omit<Player, "token"> | null;
export type View = {
  gameType: "truco" | "poker" | "blackjack" | "cacheta";
  code: string;
  host: boolean;
  mySeat: number | null;
  config: Config;
  players: PublicPlayer[];
  phase: Phase | PokerStreet | BlackjackPhase;
  scores: [number, number];
  handNumber: number;
  leader: number;
  turn: number;
  hand: (Card | null)[];
  partnerHands: { seat: number; cards: Card[] }[];
  vira?: Card;
  tricks: {
    plays: { seat: number; card: Card | null; covered: boolean }[];
    winner: Team | null;
    winningSeat: number | null;
  }[];
  current: { seat: number; card: Card | null; covered: boolean }[];
  stake: number;
  bet?: { proposed: number; proposer: Team; prior: number };
  announcement?: BetAnnouncement;
  lastRaiseTeam?: Team;
  specialTeam?: Team;
  iron: boolean;
  log: string[];
  winner?: Team;
  deadline?: number;
  messages: { name: string; text: string; at: number; reaction?: boolean }[];
  poker?: {
    phase: PokerStreet;
    hole: PokerCard[];
    board: PokerCard[];
    seats: { chips: number; folded: boolean; allIn: boolean; inHand: boolean; streetBet: number; revealed: PokerCard[] }[];
    button: number;
    smallBlind: number;
    bigBlind: number;
    level: number;
    levelEndsAt: number;
    handNumber: number;
    turn: number;
    pot: number;
    currentBet: number;
    minRaiseTo: number;
    canRaise: boolean;
    results: { amount: number; winners: number[] }[];
    winner?: number;
    turnStartedAt: number;
    actionId: number;
    lastAction?: string;
    lastActionSeat?: number;
    lastActionKind?: "fold" | "check" | "call" | "raise" | "allin";
    handLabels: (string | null)[];
  };
  blackjack?: {
    phase: BlackjackPhase;
    handNumber: number;
    dealer: (BlackjackCard | null)[];
    seats: { chips: number; insurance: number; responded: boolean; hands: { cards: BlackjackCard[]; bet: number; status: string; result?: string; returned?: number }[] }[];
    turn: number; handIndex: number; deadline: number; actionId: number;
    lastEvent?: { id: number; type: string; seat?: number; text: string };
    options: { hit: boolean; stand: boolean; double: boolean; split: boolean; surrender: boolean };
  };
  cacheta?: {
    hand: CachetaCard[];
    vira: CachetaCard;
    discard?: CachetaCard;
    stockCount: number;
    discardCount: number;
    handCounts: number[];
    turn: number;
    drawn: boolean;
    winner?: number;
    winningGroups: CachetaCard[][];
    knockableDiscardIds: string[];
    actionId: number;
    lastEvent?: { id: number; type: string; seat?: number; card?: CachetaCard; text: string };
  };
};
export type RoomSummary = {
  code: string;
  variant: Config["variant"];
  gameType: "truco" | "poker" | "blackjack" | "cacheta";
  seats: number;
  occupied: number;
  playing: boolean;
};
export type ClientAction =
  | { type: "play"; cardId: string; covered?: boolean }
  | { type: "bet" }
  | { type: "answer"; choice: "accept" | "run" | "raise" }
  | { type: "special"; play: boolean }
  | { type: "next" };
export type PokerAction =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  | { type: "raise"; amount: number }
  | { type: "allin" };
export type { BlackjackAction };
export type { CachetaAction };
