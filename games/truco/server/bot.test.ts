import { describe, expect, it } from "vitest";
import { createGame, defaultRules } from "../engine/game.js";
import { simulateGame } from "./bot.js";

describe("partidas completas", () => {
  it.each(["paulista", "mineiro"] as const)(
    "%s em 1x1, 2x2 e 3x3",
    (variant) => {
      for (const seats of [2, 4, 6] as const) {
        const g = createGame({
          variant,
          seats,
          target: 12,
          turnSeconds: 0,
          rules: defaultRules(variant),
        });
        g.players = Array.from({ length: seats }, (_, seat) => ({
          token: `bot-${seat}`,
          name: `Bot ${seat + 1}`,
          seat,
          bot: true,
          connected: true,
        }));
        simulateGame(g);
        expect(g.phase).toBe("finished");
        expect(g.scores[g.winner!]).toBeGreaterThanOrEqual(12);
      }
    },
  );
});
