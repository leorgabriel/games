import { describe, expect, it } from "vitest";
import { actCacheta, cachetaDeck, createCachetaGame, isMeld, isWildcard, winningGroups, type CachetaCard } from "./cacheta.js";
import { chooseCachetaBotAction } from "./cacheta-bot.js";
import type { Player } from "../../../shared/player.js";

const card = (rank: number, suit: CachetaCard["suit"], pack = 0) => ({ id: `${pack}-${rank}-${suit}`, rank: rank as CachetaCard["rank"], suit });
const vira = card(7, "hearts");
const players: Player[] = [
  { token: "a", name: "Ana", seat: 0, bot: false, connected: true },
  { token: "b", name: "Bot", seat: 1, bot: true, connected: true },
];
const completeHand = [
  card(2, "clubs"), card(3, "clubs"), card(4, "clubs"),
  card(5, "hearts"), card(5, "diamonds"), card(5, "spades"),
  card(9, "clubs"), card(10, "clubs"), card(11, "clubs"),
];

describe("Cacheta", () => {
  it("uses two distinct packs and defines wildcards from the vira color", () => {
    const deck = cachetaDeck();
    expect(deck).toHaveLength(104);
    expect(new Set(deck.map((c) => c.id)).size).toBe(104);
    expect(isWildcard(card(8, "hearts"), vira)).toBe(true);
    expect(isWildcard(card(8, "diamonds"), vira)).toBe(true);
    expect(isWildcard(card(8, "clubs"), vira)).toBe(false);
  });

  it("accepts multiple wildcards with a natural and rejects duplicate suits and circular runs", () => {
    expect(isMeld([card(4, "clubs"), card(8, "hearts"), card(8, "diamonds")], vira)).toBe(true);
    expect(isMeld([card(5, "clubs"), card(5, "clubs", 1), card(5, "spades")], vira)).toBe(false);
    expect(isMeld([card(14, "spades"), card(2, "spades"), card(3, "spades")], vira)).toBe(true);
    expect(isMeld([card(12, "spades"), card(13, "spades"), card(14, "spades")], vira)).toBe(true);
    expect(isMeld([card(13, "spades"), card(14, "spades"), card(2, "spades")], vira)).toBe(false);
  });

  it("validates all nine cards before declaring a winner", () => {
    const game = createCachetaGame(players, () => .5);
    game.vira = vira;
    game.hands[0] = [...completeHand];
    game.stock = [card(13, "diamonds")];
    expect(winningGroups(game.hands[0], vira)).toHaveLength(3);
    expect(() => actCacheta(game, 0, { type: "knock", cardId: completeHand[0].id })).toThrow();
    actCacheta(game, 0, { type: "draw", source: "stock" });
    expect(() => actCacheta(game, 0, { type: "knock", cardId: completeHand[0].id })).toThrow();
    actCacheta(game, 0, { type: "knock", cardId: "0-13-diamonds" });
    expect(game.phase).toBe("finished");
    expect(game.winner).toBe(0);
    expect(game.winningGroups.flat()).toHaveLength(9);
  });

  it("reshuffles the discard while preserving its top card", () => {
    const game = createCachetaGame(players, () => .5);
    game.stock = [];
    game.discard = [card(2, "hearts"), card(3, "hearts"), card(4, "hearts")];
    actCacheta(game, 0, { type: "draw", source: "stock" }, () => .5);
    expect(game.discard.map((c) => c.rank)).toEqual([4]);
    expect(game.stock).toHaveLength(1);
    expect(game.hands[0]).toHaveLength(10);
  });

  it("makes a legal bot move from draw through discard", () => {
    const game = createCachetaGame(players, () => .5);
    game.turn = 1;
    const draw = chooseCachetaBotAction(game, 1);
    expect(draw.type).toBe("draw");
    actCacheta(game, 1, draw);
    const play = chooseCachetaBotAction(game, 1);
    expect(["discard", "knock"]).toContain(play.type);
    actCacheta(game, 1, play);
    expect(game.hands[1]).toHaveLength(9);
  });

  it("completes a full game between two bots", () => {
    let seed = 123456;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x1_0000_0000; };
    const bots = players.map((player) => ({ ...player, bot: true }));
    const game = createCachetaGame(bots, random);
    for (let step = 0; step < 3000 && game.phase === "playing"; step++) {
      actCacheta(game, game.turn, chooseCachetaBotAction(game, game.turn), random);
    }
    expect(game.phase).toBe("finished");
    expect(game.winningGroups.flat()).toHaveLength(9);
  });
});
