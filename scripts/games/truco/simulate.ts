import { createGame, defaultRules } from "../../../games/truco/engine/game.js";
import { simulateGame } from "../../../games/truco/server/bot.js";

for (const variant of ["paulista", "mineiro"] as const) {
  for (const seats of [2, 4, 6] as const) {
    for (let run = 0; run < 10; run++) {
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
      if (g.winner === undefined) throw new Error("Sem vencedor");
    }
    console.log(`${variant} ${seats / 2}x${seats / 2}: 10 partidas completas`);
  }
}
