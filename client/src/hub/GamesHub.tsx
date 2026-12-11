import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { io } from "socket.io-client";
import type { RoomSummary } from "../../../shared/protocol";
import type { FpsRoomSummary } from "../../../games/fps/shared/types";
import { makeToken } from "../../../shared/token";
import { GAMES, gameEntry, playersLabel, type GameEntry } from "../games/registry";
import "./hub.css";

const FPS_MAP_NAMES: Record<string, string> = { duna: "Duna", vila: "Vila", mirante: "Mirante" };

function BrandMark() {
  return (
    <svg className="games-brand-mark" viewBox="0 0 44 44" aria-hidden="true">
      <rect x="1" y="1" width="42" height="42" rx="11" />
      <rect x="9" y="9" width="11" height="11" rx="3" className="tile gold" />
      <rect x="24" y="9" width="11" height="11" rx="3" className="tile" />
      <rect x="9" y="24" width="11" height="11" rx="3" className="tile" />
      <circle cx="29.5" cy="29.5" r="5.5" className="ring" />
    </svg>
  );
}

type TopbarProps = {
  connected: boolean;
  music: boolean;
  mute: boolean;
  onHelp: () => void;
  onMusic: () => void;
  onMute: () => void;
  /** Nome do jogo atual (dentro de uma sala); na hub fica "na rede local". */
  subtitle?: string;
  nickname?: { value: string; onChange: (value: string) => void; onCommit: () => void };
};

/** Barra do topo compartilhada pela hub e pelas salas de cartas. */
export function GamesTopbar({ connected, music, mute, onHelp, onMusic, onMute, subtitle, nickname }: TopbarProps) {
  return (
    <header className={`topbar games-topbar ${nickname ? "with-nickname" : ""}`}>
      <div className="brand games-brand">
        <BrandMark />
        <div>
          <strong>GAMES</strong>
          <small>{subtitle ?? "NA REDE LOCAL"}</small>
        </div>
      </div>
      {nickname && (
        <label className="games-nickname">
          <span>Apelido</span>
          <input
            id="nickname"
            maxLength={22}
            value={nickname.value}
            autoComplete="nickname"
            onChange={(event) => nickname.onChange(event.target.value)}
            onBlur={nickname.onCommit}
            placeholder="Como vão te chamar?"
          />
        </label>
      )}
      <div className="top-actions">
        <span className={`connection ${connected ? "online" : ""}`}>{connected ? "Conectado" : "Reconectando"}</span>
        <button className="icon-button" onClick={onHelp} aria-label="Como jogar">?</button>
        <button className="icon-button" onClick={onMusic} aria-label={music ? "Pausar música" : "Tocar música"}>{music ? "♫" : "♬"}</button>
        <button className="icon-button" onClick={onMute} aria-label={mute ? "Ativar som" : "Silenciar"}>{mute ? "♪̸" : "♪"}</button>
      </div>
    </header>
  );
}

type OpenRoom =
  | { kind: "rooms"; code: string; game: GameEntry; label: string; occupied: number; seats: number; playing: boolean }
  | { kind: "fps"; code: string; game: GameEntry; label: string; occupied: number; seats: number; playing: false };

type HubProps = {
  rooms: RoomSummary[];
  /** Card de jogo clicado: jogos de cartas abrem o modal, o FPS abre a arena. */
  onPlay: (game: GameEntry) => void;
  onJoinRoom: (code: string) => void;
  onJoinFps: (code: string) => void;
};

export function GamesHub({ rooms, onPlay, onJoinRoom, onJoinFps }: HubProps) {
  const reduceMotion = useReducedMotion();
  const [fpsRooms, setFpsRooms] = useState<FpsRoomSummary[]>([]);
  const [code, setCode] = useState("");

  // Salas do FPS vivem no namespace /fps. Enquanto a hub está aberta, ouvimos a lista com um
  // token descartável, para não reconectar nem tirar do ar uma sessão de FPS em andamento.
  useEffect(() => {
    const socket = io("/fps", { auth: { token: `hub-${makeToken()}` }, transports: ["websocket", "polling"] });
    socket.on("rooms", setFpsRooms);
    return () => {
      socket.disconnect();
    };
  }, []);

  const openRooms = useMemo<OpenRoom[]>(
    () => [
      ...rooms.map((room) => {
        const game = gameEntry(room.gameType);
        return { kind: "rooms" as const, code: room.code, game, label: game.roomLabel(room), occupied: room.occupied, seats: room.seats, playing: room.playing };
      }),
      ...fpsRooms.map((room) => ({
        kind: "fps" as const,
        code: room.code,
        game: gameEntry("fps"),
        label: `Arena FPS · ${FPS_MAP_NAMES[room.mapId] ?? room.mapId}`,
        occupied: room.occupied,
        seats: room.maxPlayers,
        playing: false as const,
      })),
    ],
    [rooms, fpsRooms],
  );

  const roomCount = (game: GameEntry) => openRooms.filter((room) => room.game.id === game.id).length;
  const join = (room: OpenRoom) => (room.kind === "fps" ? onJoinFps(room.code) : onJoinRoom(room.code));
  const submitCode = (event: FormEvent) => {
    event.preventDefault();
    const value = code.trim().toUpperCase();
    if (!value) return;
    // Os códigos das duas redes têm o mesmo formato; o FPS só lista salas em espera, então
    // se o código não está lá, é uma sala de cartas.
    if (fpsRooms.some((room) => room.code === value)) onJoinFps(value);
    else onJoinRoom(value);
  };

  return (
    <motion.main
      key="hub"
      className="games-hub"
      initial={{ opacity: 0, y: reduceMotion ? 0 : 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.35 }}
    >
      <section className="hub-intro">
        <div>
          <div className="eyebrow">SALA DE JOGOS</div>
          <h1>
            Escolha o jogo e <em>chame a galera.</em>
          </h1>
          <p>Cartas na mesa ou tiro na arena: tudo roda aqui na rede local, sem cadastro.</p>
        </div>
        <form className="hub-join" onSubmit={submitCode}>
          <label htmlFor="hub-join-code">Entrar com código</label>
          <div className="hub-join-row">
            <input
              id="hub-join-code"
              maxLength={5}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="CÓDIGO"
              autoComplete="off"
              spellCheck={false}
            />
            <button className="primary" disabled={code.trim().length < 5}>Entrar</button>
          </div>
          <small>Peça o código de 5 letras a quem criou a sala.</small>
        </form>
      </section>

      <section className="hub-grid" aria-label="Jogos">
        {GAMES.map((game, index) => {
          const count = roomCount(game);
          return (
            <motion.article
              key={game.id}
              className="hub-card"
              style={{ "--card-accent": game.accent } as CSSProperties}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduceMotion ? { duration: 0 } : { delay: 0.05 + index * 0.06, type: "spring", stiffness: 260, damping: 24 }}
              whileHover={reduceMotion ? undefined : { y: -6 }}
              whileTap={reduceMotion ? undefined : { scale: 0.985 }}
            >
              <button className="hub-card-hit" onClick={() => onPlay(game)} aria-label={`Jogar ${game.name}`}>
                <div className="hub-cover">
                  <game.Cover />
                  <span className="hub-tag">{game.category}</span>
                  {count > 0 && (
                    <span className="hub-live">
                      {count} {count === 1 ? "sala aberta" : "salas abertas"}
                    </span>
                  )}
                </div>
                <div className="hub-card-body">
                  <h2>{game.name}</h2>
                  <p>{game.tagline}</p>
                  <div className="hub-card-foot">
                    <span className="hub-players">{playersLabel(game)}</span>
                    <span className="hub-play">
                      Jogar <b aria-hidden="true">→</b>
                    </span>
                  </div>
                </div>
              </button>
            </motion.article>
          );
        })}
      </section>

      <section className="hub-rooms" aria-labelledby="hub-rooms-title">
        <div className="hub-rooms-head">
          <h2 id="hub-rooms-title">
            Salas abertas <span>{openRooms.length}</span>
          </h2>
          <small>Atualiza sozinha</small>
        </div>
        {openRooms.length ? (
          <div className="hub-room-list">
            {openRooms.map((room) => (
              <button
                key={`${room.kind}-${room.code}`}
                className="hub-room"
                style={{ "--card-accent": room.game.accent } as CSSProperties}
                onClick={() => join(room)}
              >
                <span className="hub-room-dot" aria-hidden="true" />
                <span className="hub-room-code">{room.code}</span>
                <span className="hub-room-label">{room.label}</span>
                <span className={`hub-room-state ${room.playing ? "playing" : ""}`}>{room.playing ? "Em jogo" : "Aguardando"}</span>
                <strong>
                  {room.occupied}/{room.seats}
                </strong>
              </button>
            ))}
          </div>
        ) : (
          <p className="hub-empty">Nenhuma sala aberta. Escolha um jogo acima e comece a primeira!</p>
        )}
      </section>
    </motion.main>
  );
}
