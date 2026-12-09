import type { FpsMatchStats, FpsPlayer } from "../shared/types.js";
import type { FpsWorld } from "./fps-world.js";

export function buildFpsMatchResult(players: FpsPlayer[], world: FpsWorld): NonNullable<import("../shared/types.js").FpsMatch["result"]> {
  const leaderboard: FpsMatchStats[] = players.flatMap((player) => {
    const actor = world.actors.get(player.id); if (!actor) return [];
    return [{ playerId: player.id, name: player.name, kills: actor.kills, deaths: actor.deaths, headshots: actor.headshots, shots: actor.shots, accuracy: actor.shots ? Math.round((actor.hits / actor.shots) * 100) : 0 }];
  }).sort((a,b) => b.kills-a.kills || a.deaths-b.deaths || b.headshots-a.headshots || b.accuracy-a.accuracy || a.name.localeCompare(b.name));
  const leading=leaderboard[0];
  const winners=leading?leaderboard.filter((entry)=>entry.kills===leading.kills&&entry.deaths===leading.deaths&&entry.headshots===leading.headshots).map((entry)=>entry.playerId):[];
  return { winners, leaderboard };
}
