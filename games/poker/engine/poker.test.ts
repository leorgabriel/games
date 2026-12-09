import { describe, expect, it } from "vitest";
import type { Player } from "../../../shared/player";
import {
  actPoker,
  bestPokerHand,
  createPokerGame,
  evaluatePokerHand,
  pokerDeck,
  startPokerHand,
  startPokerTournament,
  type PokerCard,
  type PokerRank,
  type PokerSuit,
} from "./poker";

const card = (rank: number, suit: PokerSuit): PokerCard => ({ id: `${rank}-${suit}`, rank: rank as PokerRank, suit });
const seat = (n: number): Player => ({ token: `t${n}`, name: `P${n}`, seat: n, bot: false, connected: true });
const settings = { startingStack: 1000, smallBlind: 50, bigBlind: 100, levelMinutes: 60 };
const table = (count: number) => createPokerGame(Array.from({ length: count }, (_, n) => seat(n)), settings);

/** Monta um deck cujo pop() entrega, em ordem: queima, flop, queima, turn, queima, river. */
const stackedDeck = (board: PokerCard[]): PokerCard[] => {
  const burn = card(2, "clubs");
  const [f1, f2, f3, turn, river] = board;
  return [river, burn, turn, burn, f3, f2, f1, burn];
};

describe("avaliação de mãos de pôquer", () => {
  it("classifica cada categoria na ordem certa", () => {
    const straightFlush = evaluatePokerHand([card(5, "spades"), card(6, "spades"), card(7, "spades"), card(8, "spades"), card(9, "spades")]);
    const quads = evaluatePokerHand([card(4, "spades"), card(4, "hearts"), card(4, "clubs"), card(4, "diamonds"), card(9, "spades")]);
    const fullHouse = evaluatePokerHand([card(4, "spades"), card(4, "hearts"), card(4, "clubs"), card(9, "diamonds"), card(9, "spades")]);
    const flush = evaluatePokerHand([card(2, "hearts"), card(5, "hearts"), card(9, "hearts"), card(11, "hearts"), card(13, "hearts")]);
    const straight = evaluatePokerHand([card(5, "spades"), card(6, "hearts"), card(7, "clubs"), card(8, "diamonds"), card(9, "spades")]);
    const trips = evaluatePokerHand([card(4, "spades"), card(4, "hearts"), card(4, "clubs"), card(9, "diamonds"), card(13, "spades")]);
    const twoPair = evaluatePokerHand([card(4, "spades"), card(4, "hearts"), card(9, "clubs"), card(9, "diamonds"), card(13, "spades")]);
    const pair = evaluatePokerHand([card(4, "spades"), card(4, "hearts"), card(7, "clubs"), card(9, "diamonds"), card(13, "spades")]);
    const high = evaluatePokerHand([card(2, "spades"), card(4, "hearts"), card(7, "clubs"), card(9, "diamonds"), card(13, "spades")]);
    expect([straightFlush[0], quads[0], fullHouse[0], flush[0], straight[0], trips[0], twoPair[0], pair[0], high[0]])
      .toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);
  });

  it("reconhece a sequência do ás baixo (A-2-3-4-5) valendo cinco", () => {
    const wheel = evaluatePokerHand([card(14, "spades"), card(2, "hearts"), card(3, "clubs"), card(4, "diamonds"), card(5, "spades")]);
    expect(wheel).toEqual([4, 5]);
    const steelWheel = evaluatePokerHand([card(14, "spades"), card(2, "spades"), card(3, "spades"), card(4, "spades"), card(5, "spades")]);
    expect(steelWheel).toEqual([8, 5]);
    // K-A-2 não forma sequência.
    expect(evaluatePokerHand([card(13, "spades"), card(14, "hearts"), card(2, "clubs"), card(3, "diamonds"), card(4, "spades")])[0]).toBe(0);
  });

  it("marca o royal flush com o critério usado pelo rótulo do servidor", () => {
    const royal = evaluatePokerHand([card(10, "hearts"), card(11, "hearts"), card(12, "hearts"), card(13, "hearts"), card(14, "hearts")]);
    expect(royal[0]).toBe(8);
    expect(royal[1]).toBe(14);
  });

  it("escolhe as cinco melhores cartas entre sete", () => {
    const score = bestPokerHand([
      card(14, "spades"), card(14, "hearts"),
      card(14, "clubs"), card(9, "diamonds"), card(9, "spades"), card(2, "hearts"), card(3, "clubs"),
    ]);
    expect(score).toEqual([6, 14, 9]);
    expect(() => bestPokerHand([card(2, "spades"), card(3, "spades")])).toThrow();
  });

  it("entrega um baralho de 52 cartas sem repetição", () => {
    const deck = pokerDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map((item) => item.id)).size).toBe(52);
  });
});

describe("apostas e potes do pôquer", () => {
  it("exige o aumento mínimo e acompanha o último aumento cheio", () => {
    const game = table(3);
    startPokerTournament(game, 0);
    expect([game.smallBlind, game.bigBlind, game.currentBet]).toEqual([50, 100, 100]);
    const first = game.turn;
    expect(() => actPoker(game, first, "raise", 150)).toThrow(/Aumento mínimo até 200/);
    actPoker(game, first, "raise", 200);
    expect(game.currentBet).toBe(200);
    expect(game.lastFullRaise).toBe(100);
    const second = game.turn;
    expect(() => actPoker(game, second, "raise", 250)).toThrow(/Aumento mínimo até 300/);
    actPoker(game, second, "raise", 400);
    expect(game.currentBet).toBe(400);
    expect(game.lastFullRaise).toBe(200);
  });

  it("recusa passar quando há aposta a pagar e recusa jogada fora da vez", () => {
    const game = table(3);
    startPokerTournament(game, 0);
    const turn = game.turn;
    expect(() => actPoker(game, turn, "check")).toThrow(/Não é possível passar/);
    expect(() => actPoker(game, (turn + 1) % 3, "call")).toThrow(/Ação indisponível/);
  });

  it("divide pote principal e pote secundário entre pilhas desiguais", () => {
    const game = table(3);
    game.seats[0].chips = 200;
    game.seats[1].chips = 500;
    game.seats[2].chips = 1000;
    startPokerTournament(game, 0);
    expect(game.turn).toBe(0);

    // Mão forçada: o pote principal vai para o assento 0 e o secundário para o assento 1.
    game.seats[0].hole = [card(14, "spades"), card(14, "diamonds")];
    game.seats[1].hole = [card(13, "spades"), card(13, "diamonds")];
    game.seats[2].hole = [card(12, "spades"), card(12, "diamonds")];
    game.deck = stackedDeck([card(2, "clubs"), card(7, "diamonds"), card(9, "spades"), card(11, "hearts"), card(4, "clubs")]);

    actPoker(game, 0, "allin");
    actPoker(game, 1, "allin");
    actPoker(game, 2, "call");

    expect(game.showdownReached).toBe(true);
    expect(game.board).toHaveLength(5);
    expect(game.results).toEqual([
      { amount: 600, winners: [0] },
      { amount: 600, winners: [1] },
    ]);
    expect([game.seats[0].chips, game.seats[1].chips, game.seats[2].chips]).toEqual([600, 600, 500]);
    // Nenhuma ficha criada nem destruída.
    expect(game.seats.reduce((total, item) => total + item.chips, 0)).toBe(1700);
    expect(game.pot).toBe(0);
  });

  it("entrega o pote sem showdown quando todos desistem e não revela cartas", () => {
    const game = table(3);
    startPokerTournament(game, 0);
    const chipsBefore = game.seats.map((item) => item.chips);
    const pot = game.pot;
    actPoker(game, game.turn, "fold");
    actPoker(game, game.turn, "fold");
    expect(game.showdownReached).toBe(false);
    expect(game.phase).toBe("handOver");
    const winner = game.results[0].winners[0];
    expect(game.results[0].amount).toBe(pot);
    expect(game.seats[winner].chips).toBe(chipsBefore[winner] + pot);
  });

  it("valida a configuração do torneio", () => {
    const players = [seat(0), seat(1)];
    expect(() => createPokerGame(players, { ...settings, bigBlind: 50 })).toThrow(/Blinds inválidos/);
    expect(() => createPokerGame(players, { ...settings, startingStack: 10 })).toThrow(/Pilha inicial inválida/);
    expect(() => createPokerGame(players, { ...settings, levelMinutes: 0 })).toThrow(/níveis inválida/);
    expect(() => createPokerGame([seat(0)], settings)).toThrow(/pelo menos dois jogadores/);
  });

  it("sobe os blinds conforme o nivel do torneio", () => {
    const game = table(3);
    startPokerTournament(game, 0);
    expect([game.smallBlind, game.bigBlind]).toEqual([50, 100]);
    actPoker(game, game.turn, "fold");
    actPoker(game, game.turn, "fold");
    expect(game.phase).toBe("handOver");
    // Duas horas depois, com niveis de 60 minutos, o fator da escada e 2.
    startPokerHand(game, 2 * 60 * 60_000);
    expect(game.level).toBe(2);
    expect([game.smallBlind, game.bigBlind]).toEqual([100, 200]);
  });
});
