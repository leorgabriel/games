import type { FpsTeam } from "../shared/map.js";
import type { FpsMatch, FpsMatchStats, FpsPlayer, FpsTeamScore } from "../shared/types.js";
import type { FpsWorld } from "./fps-world.js";

/** Abates somados de cada time. */
export function fpsTeamScore(world: FpsWorld): FpsTeamScore {
  const score: FpsTeamScore = { ct: 0, tr: 0 };
  for (const actor of world.actors.values()) score[actor.team] += actor.kills;
  return score;
}

/** Mata-mata em equipe: vence o time com mais abates; o placar individual desempata o pódio. */
export function buildFpsMatchResult(players: FpsPlayer[], world: FpsWorld): NonNullable<FpsMatch["result"]> {
  const leaderboard: FpsMatchStats[] = players.flatMap((player) => {
    const actor = world.actors.get(player.id); if (!actor) return [];
    return [{ playerId: player.id, name: player.name, team: actor.team, kills: actor.kills, deaths: actor.deaths, headshots: actor.headshots, shots: actor.shots, accuracy: actor.shots ? Math.round((actor.hits / actor.shots) * 100) : 0 }];
  }).sort((a,b) => b.kills-a.kills || a.deaths-b.deaths || b.headshots-a.headshots || b.accuracy-a.accuracy || a.name.localeCompare(b.name));
  const teamScore = fpsTeamScore(world);
  const winningTeam: FpsTeam | null = teamScore.ct === teamScore.tr ? null : teamScore.ct > teamScore.tr ? "ct" : "tr";
  const winners = winningTeam ? leaderboard.filter((entry) => entry.team === winningTeam).map((entry) => entry.playerId) : [];
  return { winners, winningTeam, teamScore, leaderboard };
}
