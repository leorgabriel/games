import { describe, expect, it } from "vitest";
import { actBlackjack, blackjackOptions, blackjackValue, createBlackjackGame, type BlackjackCard, type BlackjackGame } from "./blackjack.js";
import type { Player } from "../../../shared/player.js";

const player: Player = { token: "human", name: "Ana", seat: 0, bot: false, connected: true };
const card = (rank: number, id: string): BlackjackCard => ({ id, rank: rank as BlackjackCard["rank"], suit: "spades" });
const game = (stack = 10000) => createBlackjackGame([player], { startingStack: stack, minBet: 10, maxBet: Math.min(1000, stack) });
const deck = (g: BlackjackGame, ...order: BlackjackCard[]) => { g.deck = [...order].reverse(); };

describe("blackjack", () => {
  it("conta ases como 1 ou 11 sem estourar", () => {
    expect(blackjackValue([card(14, "a"), card(14, "b"), card(9, "c")])).toEqual({ total: 21, soft: true });
    expect(blackjackValue([card(14, "a"), card(14, "b"), card(10, "c")])).toEqual({ total: 12, soft: false });
  });
  it("paga blackjack natural em 3:2 e não confunde 21 do dealer com natural", () => {
    const g = game(); deck(g, card(14, "p1"), card(9, "d1"), card(13, "p2"), card(7, "d2"), card(5, "d3"));
    actBlackjack(g, 0, { type: "bet", amount: 10 });
    expect(g.phase).toBe("settled"); expect(g.seats[0].chips).toBe(10015); expect(g.seats[0].hands[0].result).toBe("blackjack");
  });
  it("revela blackjack do dealer antes das ações e paga seguro separadamente", () => {
    const g = game(); deck(g, card(9, "p1"), card(14, "d1"), card(8, "p2"), card(13, "d2"));
    actBlackjack(g, 0, { type: "bet", amount: 10 }); expect(g.phase).toBe("insurance");
    actBlackjack(g, 0, { type: "insurance", take: true });
    expect(g.phase).toBe("settled"); expect(g.seats[0].chips).toBe(10000); expect(g.seats[0].hands[0].result).toBe("lose");
  });
  it("devolve a aposta em empate", () => {
    const g = game(); deck(g, card(10, "p1"), card(13, "d1"), card(12, "p2"), card(10, "d2"));
    actBlackjack(g, 0, { type: "bet", amount: 10 }); actBlackjack(g, 0, { type: "stand" });
    expect(g.seats[0].hands[0].result).toBe("push"); expect(g.seats[0].chips).toBe(10000);
  });
  it("divide ases, dá uma carta a cada mão e não paga 3:2 pelo 21 dividido", () => {
    const g = game(); deck(g, card(14, "p1"), card(9, "d1"), card(14, "p2"), card(8, "d2"), card(13, "s1"), card(2, "s2"));
    actBlackjack(g, 0, { type: "bet", amount: 10 }); actBlackjack(g, 0, { type: "split" });
    expect(g.phase).toBe("settled"); expect(g.seats[0].hands).toHaveLength(2);
    expect(g.seats[0].hands.map((h) => h.cards.length)).toEqual([2, 2]);
    expect(g.seats[0].hands[0].result).toBe("win"); expect(g.seats[0].hands[0].returned).toBe(20);
    expect(blackjackOptions(g, 0).split).toBe(false);
  });
  it("dealer para no 17 suave", () => {
    const g = game(); deck(g, card(10, "p1"), card(14, "d1"), card(7, "p2"), card(6, "d2"), card(5, "extra"));
    actBlackjack(g, 0, { type: "bet", amount: 10 }); actBlackjack(g, 0, { type: "insurance", take: false }); actBlackjack(g, 0, { type: "stand" });
    expect(g.dealer).toHaveLength(2); expect(g.seats[0].hands[0].result).toBe("push");
  });
  it("dobrar retira outra aposta, dá apenas uma carta e paga a vitória", () => {
    const g = game(); deck(g, card(5, "p1"), card(9, "d1"), card(6, "p2"), card(7, "d2"), card(10, "p3"), card(10, "d3"));
    actBlackjack(g, 0, { type: "bet", amount: 10 }); actBlackjack(g, 0, { type: "double" });
    expect(g.seats[0].hands[0].cards).toHaveLength(3); expect(g.seats[0].hands[0].bet).toBe(20);
    expect(g.seats[0].chips).toBe(10020);
  });
  it("preserva meia ficha em rendição de aposta ímpar", () => {
    const g = game(); deck(g, card(10, "p1"), card(9, "d1"), card(6, "p2"), card(7, "d2"));
    actBlackjack(g, 0, { type: "bet", amount: 11 }); actBlackjack(g, 0, { type: "surrender" });
    expect(g.seats[0].chips).toBe(9994.5);
  });
  it("devolve metade em rendição e permite recarga entre rodadas", () => {
    const g = game(100); deck(g, card(10, "p1"), card(9, "d1"), card(6, "p2"), card(7, "d2"));
    actBlackjack(g, 0, { type: "bet", amount: 10 }); actBlackjack(g, 0, { type: "surrender" });
    expect(g.seats[0].chips).toBe(95);
    g.seats[0].chips = 5; g.phase = "betting"; g.seats[0].hands = []; g.seats[0].responded = false;
    actBlackjack(g, 0, { type: "rebuy" }); expect(g.seats[0].chips).toBe(100);
  });
});
