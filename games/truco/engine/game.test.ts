import { describe, expect, it } from "vitest";
import { deck, nextRank, strength } from "./cards.js";
import {
  Config,
  createGame,
  defaultRules,
  decideSpecial,
  finishHand,
  playCard,
  requestBet,
  respondBet,
  resolveHand,
  startHand,
  stakes,
} from "./game.js";

const config = (
  variant: "paulista" | "mineiro" = "paulista",
  seats: 2 | 4 | 6 = 2,
): Config => ({
  variant,
  seats,
  target: 12,
  turnSeconds: 0,
  rules: defaultRules(variant),
});
const ready = (
  variant: "paulista" | "mineiro" = "paulista",
  seats: 2 | 4 | 6 = 2,
) => {
  const g = createGame(config(variant, seats));
  g.players = Array.from({ length: seats }, (_, i) => ({
    token: `p${i}`,
    name: `P${i}`,
    seat: i,
    bot: true,
    connected: true,
  }));
  startHand(g, () => 0.3);
  return g;
};

describe("cartas e manilhas", () => {
  it("tem 40 cartas distintas", () =>
    expect(new Set(deck().map((c) => c.id)).size).toBe(40));
  it("vira de 3 volta ao 4", () => expect(nextRank("3")).toBe("4"));
  it("ordena manilhas paulistas por naipe", () => {
    const cards = deck();
    const vira = cards.find((c) => c.id === "3-clubs")!;
    const scores = [
      "4-clubs",
      "4-hearts",
      "4-spades",
      "4-diamonds",
      "3-clubs",
    ].map((id) =>
      strength(
        cards.find((c) => c.id === id)!,
        "paulista",
        vira,
      ),
    );
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });
  it("ordena manilhas fixas mineiras", () => {
    const cards = deck();
    const scores = [
      "4-clubs",
      "7-hearts",
      "A-spades",
      "7-diamonds",
      "3-clubs",
      "2-clubs",
    ].map((id) =>
      strength(
        cards.find((c) => c.id === id)!,
        "mineiro",
      ),
    );
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(
      strength(
        cards.find((c) => c.id === "K-clubs")!,
        "mineiro",
      ),
    ).toBe(
      strength(
        cards.find((c) => c.id === "K-hearts")!,
        "mineiro",
      ),
    );
  });
});

describe("rodadas e aposta", () => {
  it.each([
    [[null, 0], 0],
    [[0, null], 0],
    [[0, 1, null], 0],
    [[null, null, 1], 1],
    [[null, null, null], null],
    [[0, 1, 1], 1],
  ] as const)("resolve %j como %j", (rounds, result) =>
    expect(resolveHand([...rounds])).toBe(result),
  );
  it("rejeita carta alheia e vez incorreta", () => {
    const g = ready();
    expect(() => playCard(g, 1, g.hands[1][0].id)).toThrow("Não é sua vez");
    expect(() => playCard(g, 0, g.hands[1][0].id)).toThrow(
      "Carta não pertence",
    );
  });
  it.each(["paulista", "mineiro"] as const)(
    "escada de %s e pontos por correr",
    (variant) => {
      const g = ready(variant);
      const ladder = stakes(g);
      requestBet(g, 0);
      expect(g.bet?.proposed).toBe(ladder[1]);
      respondBet(g, 1, "raise");
      expect(g.bet?.proposed).toBe(ladder[2]);
      respondBet(g, 0, "run");
      expect(g.scores[1]).toBe(ladder[1]);
    },
  );
  it("impede aumento consecutivo do mesmo time após aceitar", () => {
    const g = ready();
    requestBet(g, 0);
    respondBet(g, 1, "accept");
    expect(() => requestBet(g, 0)).toThrow("último aumento");
  });
});

describe("mãos especiais e formatos", () => {
  it.each([2, 4, 6] as const)(
    "distribui 3 cartas em %i assentos para as duas variantes",
    (seats) => {
      for (const variant of ["paulista", "mineiro"] as const) {
        const g = ready(variant, seats);
        expect(g.hands).toHaveLength(seats);
        expect(g.hands.every((hand) => hand.length === 3)).toBe(true);
        expect(g.vira !== undefined).toBe(variant === "paulista");
      }
    },
  );
  it.each(["paulista", "mineiro"] as const)(
    "decisão especial de %s",
    (variant) => {
      const g = ready(variant);
      g.scores[0] = g.config.rules.maoEspecialNoPontoN;
      g.phase = "handOver";
      startHand(g, () => 0.2);
      expect(g.phase).toBe("special");
      expect(() => requestBet(g, g.turn)).toThrow();
      decideSpecial(g, 0, true);
      expect(g.stake).toBe(stakes(g)[1]);
    },
  );
  it("mão de ferro esconde aposta e vale a partida", () => {
    const g = ready();
    g.scores = [11, 11];
    g.phase = "handOver";
    startHand(g, () => 0.2);
    expect(g.iron).toBe(true);
    expect(g.stake).toBe(12);
    expect(() => requestBet(g, g.turn)).toThrow();
  });
  it("encerra partida ao atingir meta", () => {
    const g = ready();
    g.scores[0] = 11;
    finishHand(g, 0, 1);
    expect(g.phase).toBe("finished");
    expect(g.winner).toBe(0);
  });
});
