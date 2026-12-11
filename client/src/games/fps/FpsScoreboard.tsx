import type { FpsTeam } from "../../../../games/fps/shared/map";
import type { FpsRosterEntry, FpsTeamScore } from "../../../../games/fps/shared/types";
import { FPS_WEAPONS, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { TEAM_NAME } from "./characterModel";

/** Roster (nome, estatísticas) com o que muda na partida: vivo e arma na mão. */
export type FpsScoreboardRow = FpsRosterEntry & { alive: boolean; weapon: FpsWeaponId };
type Props = { players: FpsScoreboardRow[]; score: FpsTeamScore; myId: string; mapName: string; clock: string; killLimit: number };

const ratio = (kills: number, deaths: number) => deaths ? (kills / deaths).toFixed(2) : kills ? kills.toFixed(2) : "0.00";

/**
 * Placar do Tab: um painel por time (CT azul em cima, TR laranja embaixo), placar grande do
 * time à esquerda e, por jogador, abates, mortes, K/D, tiros na cabeça, precisão e ping lógico.
 */
export function FpsScoreboard({ players, score, myId, mapName, clock, killLimit }: Props) {
  const leading: FpsTeam | null = score.ct === score.tr ? null : score.ct > score.tr ? "ct" : "tr";
  const team = (side: FpsTeam) => {
    const rows = players.filter((player) => player.team === side)
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.headshots - a.headshots || a.name.localeCompare(b.name));
    return (
      <section className={`fps-board-team fps-board-${side}${leading === side ? " leading" : ""}`}>
        <div className="fps-board-score">
          <strong>{score[side]}</strong>
          <span>{TEAM_NAME[side]}</span>
          <small>{rows.filter((row) => row.alive).length}/{rows.length} vivos</small>
        </div>
        <div className="fps-board-table">
          <div className="fps-board-head"><span>JOGADOR</span><span>ARMA</span><span>A</span><span>M</span><span>K/D</span><span>HS</span><span>PREC.</span></div>
          {rows.map((player) => (
            <div key={player.id} className={`fps-board-row${player.id === myId ? " mine" : ""}${player.alive ? "" : " dead"}`}>
              <b>{player.isBot ? <i>BOT</i> : null}{player.name}{player.id === myId ? " · você" : ""}</b>
              <span>{player.alive ? FPS_WEAPONS[player.weapon]?.name ?? "" : "✝"}</span>
              <span>{player.kills}</span><span>{player.deaths}</span><span>{ratio(player.kills, player.deaths)}</span>
              <span>{player.headshots}</span><span>{player.shots ? Math.round(player.hits / player.shots * 100) : 0}%</span>
            </div>))}
          {!rows.length && <div className="fps-board-empty">Ninguém neste time</div>}
        </div>
      </section>
    );
  };
  return (
    <div className="fps-scoreboard" role="dialog" aria-label="Placar da partida">
      <header><span>{mapName.toUpperCase()} · MATA-MATA EM EQUIPE</span><strong>{clock}</strong><span>{killLimit ? `Vence quem fizer ${killLimit}` : "Vence quem tiver mais abates no fim"}</span></header>
      {team("ct")}
      {team("tr")}
      <small className="fps-board-foot">Solte <kbd>Tab</kbd> para fechar</small>
    </div>
  );
}
