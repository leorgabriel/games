import type { FpsTeam } from "../shared/map.js";
import type { FpsMatch, FpsMatchStats, FpsPlayer, FpsTeamScore } from "../shared/types.js";
import { actorStats, type FpsWorld } from "./fps-world.js";

/**
 * Placar dos times. É contado no próprio abate (ver `combatAction`) e não somando os abates de
 * quem está na sala: quem sai não leva embora os pontos do time.
 */
export function fpsTeamScore(world: FpsWorld): FpsTeamScore {
  return { ...world.teamScore };
}

/** Mata-mata em equipe: vence o time com mais abates; o placar individual desempata o pódio. */
export function buildFpsMatchResult(players: FpsPlayer[], world: FpsWorld): NonNullable<FpsMatch["result"]> {
  const present: FpsMatchStats[] = players.flatMap((player) => {
    const actor = world.actors.get(player.id); if (!actor) return [];
    return [actorStats(actor, player.name)];
  });
  // Quem saiu no meio da partida continua no placar final com o que fez.
  const leaderboard = [...present, ...world.departed.filter((entry) => !present.some((item) => item.playerId === entry.playerId))]
    .sort((a,b) => b.kills-a.kills || a.deaths-b.deaths || b.headshots-a.headshots || b.accuracy-a.accuracy || a.name.localeCompare(b.name));
  const teamScore = fpsTeamScore(world);
  const winningTeam: FpsTeam | null = teamScore.ct === teamScore.tr ? null : teamScore.ct > teamScore.tr ? "ct" : "tr";
  const winners = winningTeam ? leaderboard.filter((entry) => entry.team === winningTeam).map((entry) => entry.playerId) : [];
  return { winners, winningTeam, teamScore, leaderboard };
}
