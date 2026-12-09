import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { io, Socket } from "socket.io-client";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/space-grotesk/700.css";
import { nextRank, type Card } from "../../games/truco/engine/cards";
import type { Config, Team } from "../../games/truco/engine/game";
import { defaultRules } from "../../games/truco/engine/game";
import type { ClientAction, RoomSummary, View } from "../../shared/protocol";
import type { PokerAction } from "../../shared/protocol";
import { makeToken } from "../../shared/token";
import "./style.css";
import { PokerTable } from "./games/poker/PokerTable";
import { BlackjackTable } from "./games/blackjack/BlackjackTable";
import { CachetaTable } from "./games/cacheta/CachetaTable";
const FpsApp = React.lazy(() => import("./games/fps/FpsApp"));

const glyph: Record<string, string> = {
  clubs: "♣",
  hearts: "♥",
  spades: "♠",
  diamonds: "♦",
};
const suitName: Record<string, string> = {
  clubs: "paus",
  hearts: "copas",
  spades: "espadas",
  diamonds: "ouros",
};
const colors = ["blue", "red"];
const teamName = (team: Team) => (team === 0 ? "Azul" : "Vermelho");
const defaultConfig = (): Config => ({
  gameType: "truco",
  variant: "paulista",
  seats: 4,
  target: 12,
  turnSeconds: 0,
  rules: defaultRules("paulista"),
  poker: { startingStack: 10000, smallBlind: 50, bigBlind: 100, levelMinutes: 10 },
  blackjack: { startingStack: 10000, minBet: 10, maxBet: 1000 },
});

function CardFace({
  card,
  back = false,
  small = false,
  highlighted = false,
  onClick,
  disabled = false,
}: {
  card?: Card | null;
  back?: boolean;
  small?: boolean;
  highlighted?: boolean;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const hidden = back || !card;
  return (
    <button
      type="button"
      disabled={disabled || !onClick}
      onClick={onClick}
      aria-label={
        hidden ? "Carta virada" : `${card.rank} de ${suitName[card.suit]}`
      }
      className={`card ${hidden ? "card-back" : ""} ${small ? "card-small" : ""} ${highlighted ? "card-highlight" : ""} ${onClick && !disabled ? "card-playable" : ""}`}
    >
      {hidden ? (
        <span className="card-back-mark">T</span>
      ) : (
        <>
          <span className={`card-corner ${card.suit}`}>
            {card.rank}
            <span>{glyph[card.suit]}</span>
          </span>
          <span className={`card-center ${card.suit}`}>{glyph[card.suit]}</span>
          <span className={`card-corner card-bottom ${card.suit}`}>
            {card.rank}
            <span>{glyph[card.suit]}</span>
          </span>
        </>
      )}
    </button>
  );
}

function HostSwap({
  players,
  onSwap,
}: {
  players: View["players"];
  onSwap: (from: number, to: number) => void;
}) {
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(1);
  return (
    <div className="host-swap">
      <strong>Organizar assentos</strong>
      <label>
        De{" "}
        <select value={from} onChange={(e) => setFrom(Number(e.target.value))}>
          {players.map((p, i) => (
            <option key={i} value={i}>
              {i + 1}. {p?.name || "Livre"}
            </option>
          ))}
        </select>
      </label>
      <label>
        Para{" "}
        <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
          {players.map((p, i) => (
            <option key={i} value={i}>
              {i + 1}. {p?.name || "Livre"}
            </option>
          ))}
        </select>
      </label>
      <button className="secondary" onClick={() => onSwap(from, to)}>
        Trocar
      </button>
    </div>
  );
}

function App() {
  const [name, setName] = useState(localStorage.getItem("truco-name") || "");
  const [fpsMode, setFpsMode] = useState(false);
  const [token] = useState(() => {
    const saved = localStorage.getItem("truco-token");
    if (saved) return saved;
    const fresh = makeToken();
    localStorage.setItem("truco-token", fresh);
    return fresh;
  });
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [config, setConfig] = useState<Config>(defaultConfig);
  const [joinCode, setJoinCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [help, setHelp] = useState(false);
  const [chat, setChat] = useState("");
  const [covered, setCovered] = useState(false);
  const [error, setError] = useState("");
  const [mute, setMute] = useState(localStorage.getItem("truco-mute") === "1");
  const [music, setMusic] = useState(false);
  const [volume, setVolume] = useState(0.35);
  const [clock, setClock] = useState(Date.now());
  const [impact, setImpact] = useState("");
  const [impactTeam, setImpactTeam] = useState<Team>(0);
  const [roundImpact, setRoundImpact] = useState<{
    team: Team | null;
    id: string;
  } | null>(null);
  const [touchInput, setTouchInput] = useState(
    () => window.matchMedia("(hover: none) and (pointer: coarse)").matches,
  );
  const [handHovered, setHandHovered] = useState(false);
  const [handFocused, setHandFocused] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const draggedAt = useRef(0);
  const lastLog = useRef("");
  const lastAnnouncement = useRef(0);
  const lastTrick = useRef("");
  useEffect(() => {
    if (fpsMode) { setSocket(null); setConnected(false); return; }
    const s = io({ auth: { token }, transports: ["websocket", "polling"] });
    s.on("connect", () => setConnected(true));
    s.on("disconnect", () => setConnected(false));
    s.on("rooms", setRooms);
    s.on("state", (state: View) => setView(state));
    s.on("left", () => setView(null));
    s.on("errorMessage", (message: string) => {
      setError(message);
      setTimeout(() => setError(""), 4500);
    });
    setSocket(s);
    return () => {
      s.disconnect();
    };
  }, [token, fpsMode]);
  useEffect(() => {
    const query = window.matchMedia("(hover: none) and (pointer: coarse)");
    const update = () => setTouchInput(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setCovered(false);
    setHandHovered(false);
    setHandFocused(false);
  }, [view?.handNumber]);
  useEffect(() => {
    if (!music || mute) return;
    let step = 0;
    const id = setInterval(() => {
      try {
        audio.current ??= new AudioContext();
        const context = audio.current;
        const osc = context.createOscillator();
        const gain = context.createGain();
        osc.type = "sine";
        osc.frequency.value = [196, 246.94, 293.66, 246.94][step++ % 4];
        gain.gain.setValueAtTime(volume * 0.035, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(
          0.001,
          context.currentTime + 0.6,
        );
        osc.connect(gain).connect(context.destination);
        osc.start();
        osc.stop(context.currentTime + 0.6);
      } catch {
        /* música opcional */
      }
    }, 900);
    return () => clearInterval(id);
  }, [music, mute, volume]);
  useEffect(() => {
    if (!view) return;
    const latest = view.log.at(-1) || "";
    if (latest !== lastLog.current) {
      lastLog.current = latest;
      if (/pediu|aumentou|ganhou/.test(latest))
        sound(latest.includes("ganhou") ? 700 : 300);
    }
  }, [view?.log]);
  useEffect(() => {
    const announcement = view?.announcement;
    if (!announcement || announcement.id === lastAnnouncement.current) return;
    lastAnnouncement.current = announcement.id;
    setImpactTeam(announcement.team);
    setImpact(announcement.text);
    const timeout = window.setTimeout(() => setImpact(""), 2400);
    return () => window.clearTimeout(timeout);
  }, [view?.announcement?.id]);
  useEffect(() => {
    if (!view || view.tricks.length === 0) return;
    const trick = view.tricks.at(-1)!;
    const id = `${view.handNumber}-${view.tricks.length}`;
    if (lastTrick.current === id) return;
    lastTrick.current = id;
    setRoundImpact({ team: trick.winner, id });
    sound(trick.winner === null ? 260 : 520);
    const timeout = window.setTimeout(() => setRoundImpact(null), 2100);
    return () => window.clearTimeout(timeout);
  }, [view?.handNumber, view?.tricks.length]);
  function sound(frequency: number) {
    if (mute) return;
    try {
      audio.current ??= new AudioContext();
      const context = audio.current;
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(frequency, context.currentTime);
      osc.frequency.exponentialRampToValueAtTime(
        frequency * 1.5,
        context.currentTime + 0.18,
      );
      gain.gain.setValueAtTime(volume * 0.22, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.23);
      osc.connect(gain).connect(context.destination);
      osc.start();
      osc.stop(context.currentTime + 0.24);
    } catch {
      /* áudio opcional */
    }
  }
  const emit = (event: string, data?: unknown) => {
    if (socket?.connected) socket.emit(event, data);
    else setError("Sem conexão com o servidor");
  };
  const act = (value: ClientAction) => emit("action", value);
  const saveName = () => {
    localStorage.setItem("truco-name", name.trim());
    return !!name.trim();
  };
  const openFps = () => {
    if (!saveName()) { setError("Digite seu apelido"); return; }
    setFpsMode(true);
  };
  const create = () => {
    if (!saveName()) {
      setError("Digite seu apelido");
      return;
    }
    emit("create", { name: name.trim(), config });
    setCreating(false);
  };
  const join = (code: string) => {
    if (!saveName()) {
      setError("Digite seu apelido");
      return;
    }
    emit("join", { code, name: name.trim() });
  };
  const isMyTurn =
    view?.gameType === "truco" &&
    view?.mySeat !== null &&
    view?.mySeat === view?.turn &&
    view?.phase === "playing";
  const canBet =
    view?.gameType === "truco" &&
    isMyTurn &&
    !view?.iron &&
    view?.specialTeam === undefined &&
    !!view &&
    view.stake < 12 &&
    view.lastRaiseTeam !== view.mySeat! % 2;
  const isResponder =
    !!view &&
    view.phase === "bet" &&
    view.mySeat !== null &&
    view.mySeat !== undefined &&
    view.bet?.proposer !== view.mySeat % 2 &&
    (view.config.rules.response === "team" ||
      view.mySeat === (view.turn + 1) % view.config.seats);
  const specialResponder =
    !!view &&
    view.phase === "special" &&
    view.mySeat !== null &&
    view.mySeat !== undefined &&
    view.mySeat % 2 === view.specialTeam;
  const remaining = view?.deadline
    ? Math.max(0, Math.ceil((view.deadline - clock) / 1000))
    : 0;
  const teamCounts = view?.players.reduce<[number, number]>(
    (counts, player, seat) => {
      if (player) counts[seat % 2]++;
      return counts;
    },
    [0, 0],
  ) ?? [0, 0];
  const lastEvent = view?.log.at(-1) || "";
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      )
        return;
      if (!view || !isMyTurn) return;
      if (["1", "2", "3"].includes(event.key)) {
        const i = Number(event.key) - 1;
        const c = view.hand[i];
        if (c || (view.iron && i < view.hand.length))
          act({ type: "play", cardId: view.iron ? String(i) : c!.id, covered });
      }
      if (event.key.toLowerCase() === "t" && canBet) act({ type: "bet" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, isMyTurn, covered, canBet, socket]);
  const completedTrick =
    view && view.current.length === 0 ? view.tricks.at(-1) : undefined;
  const displayPlays = completedTrick?.plays ?? view?.current ?? [];

  if (fpsMode) return <React.Suspense fallback={<div className="fps-loading">Preparando arena FPS…</div>}><FpsApp name={name.trim()} token={token} onExit={() => setFpsMode(false)} /></React.Suspense>;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-symbol">
            T<span>♠</span>
          </div>
          <div>
            <strong>TRUCO</strong>
            <small>DE MESA</small>
          </div>
        </div>
        <div className="top-actions">
          <span className={`connection ${connected ? "online" : ""}`}>
            {connected ? "Conectado" : "Reconectando"}
          </span>
          <button
            className="icon-button"
            onClick={() => setHelp(true)}
            aria-label="Como jogar"
          >
            ?
          </button>
          <button
            className="icon-button"
            onClick={() => setMusic(!music)}
            aria-label={music ? "Pausar música" : "Tocar música"}
          >
            {music ? "♫" : "♬"}
          </button>
          <button
            className="icon-button"
            onClick={() => {
              setMute(!mute);
              localStorage.setItem("truco-mute", mute ? "0" : "1");
            }}
            aria-label={mute ? "Ativar som" : "Silenciar"}
          >
            {mute ? "♪̸" : "♪"}
          </button>
        </div>
      </header>
      {view?.phase === "lobby" && view.host && (
        <HostSwap
          players={view.players}
          onSwap={(from, to) => emit("swap", { from, to })}
        />
      )}
      <AnimatePresence mode="wait">
        {!view ? (
          <motion.main
            key="home"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="home"
          >
            <div className="hero">
              <div className="eyebrow">A MESA ESTÁ POSTA</div>
              <h1>
                Truco, pôquer, blackjack e cacheta para reunir <em>todo mundo.</em>
              </h1>
              <p>
                Crie uma sala, escolha seu jogo, chame seus amigos e jogue pela rede local.
              </p>
              <div className="hero-cards">
                <CardFace card={{ id: "4-clubs", rank: "4", suit: "clubs" }} />
                <CardFace
                  card={{ id: "7-hearts", rank: "7", suit: "hearts" }}
                />
                <CardFace back />
              </div>
            </div>
            <section className="home-panel">
              <label className="field-label" htmlFor="nickname">
                SEU APELIDO
              </label>
              <input
                id="nickname"
                maxLength={22}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Como vão te chamar na mesa?"
              />
              <button className="primary big" onClick={() => setCreating(true)}>
                Criar nova sala
              </button>
              <button className="fps-home-entry" onClick={openFps}>
                <span className="fps-home-icon">✧</span><span><strong>Jogar FPS</strong><small>Explore a arena 3D na rede local</small></span><b>↗</b>
              </button>
              <div className="separator">
                <span>ou entre na mesa</span>
              </div>
              <div className="join-row">
                <input
                  aria-label="Código da sala"
                  maxLength={5}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="CÓDIGO"
                />
                <button className="secondary" onClick={() => join(joinCode)}>
                  Entrar
                </button>
              </div>
              <div className="open-rooms">
                <h3>
                  Salas abertas <span>{rooms.length}</span>
                </h3>
                {rooms.length ? (
                  rooms.map((room) => (
                    <button
                      key={room.code}
                      onClick={() => join(room.code)}
                      className="room-row"
                    >
                      <span className="room-code">{room.code}</span>
                      <span>
                        {room.gameType === "cacheta" ? "Cacheta" : room.gameType === "blackjack" ? "Blackjack · 21" : room.gameType === "poker" ? "Poker · Texas Hold’em" : `${room.variant === "paulista" ? "Paulista" : "Mineiro"} · ${room.seats / 2}x${room.seats / 2}`}
                      </span>
                      <strong>
                        {room.occupied}/{room.seats}
                      </strong>
                    </button>
                  ))
                ) : (
                  <p>Nenhuma sala aberta. Comece a primeira!</p>
                )}
              </div>
            </section>
          </motion.main>
        ) : view.phase === "lobby" ? (
          <motion.main
            key="lobby"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="lobby layout"
          >
            <div className="section-head">
              <div>
                <div className="eyebrow">SALA DE ESPERA</div>
                <h1>Prepare a mesa.</h1>
                <p>Compartilhe o código com seus amigos na mesma rede.</p>
              </div>
              <div className="code-box">
                <small>CÓDIGO DA SALA</small>
                <strong>{view.code}</strong>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(view.code);
                  }}
                >
                  Copiar código
                </button>
              </div>
            </div>
            <div className="lobby-grid">
              <section className="seat-panel">
                <div className="panel-title">
                  <h2>Jogadores</h2>
                  <span>
                    {view.players.filter(Boolean).length}/{view.config.seats}
                  </span>
                </div>
                {view.gameType === "truco" && <div
                  className="team-choice"
                  role="group"
                  aria-label="Escolha seu time"
                >
                  <span>Seu time</span>
                  {([0, 1] as const).map((team) => {
                    const selected =
                      view.mySeat !== null && view.mySeat % 2 === team;
                    const full = teamCounts[team] >= view.config.seats / 2;
                    return (
                      <button
                        key={team}
                        type="button"
                        className={`team-choice-button ${team === 0 ? "team-blue-choice" : "team-red-choice"} ${selected ? "selected" : ""}`}
                        disabled={selected || full}
                        onClick={() => emit("team", team)}
                      >
                        Time {teamName(team)}{" "}
                        <small>
                          {teamCounts[team]}/{view.config.seats / 2}
                        </small>
                      </button>
                    );
                  })}
                </div>}
                <div className="seat-list">
                  {view.players.map((p, i) => (
                    <div key={i} className={`seat-row team-${colors[i % 2]}`}>
                      <div className="seat-num">{i + 1}</div>
                      <div className="avatar">
                        {p?.bot
                          ? "♟"
                          : p?.name?.slice(0, 1).toUpperCase() || "+"}
                      </div>
                      <div className="seat-info">
                        <strong>
                          {p?.name || "Assento livre"}{" "}
                          {i === view.mySeat ? "(você)" : ""}
                        </strong>
                        <small>{view.gameType !== "truco" ? "Participante" : `Time ${teamName((i % 2) as Team)}`} {p?.bot ? "· Bot" : ""}</small>
                      </div>
                      {!p && view.host && (
                        <button
                          className="text-button"
                          onClick={() => emit("bot", i)}
                        >
                          + Bot
                        </button>
                      )}
                      {p?.bot && view.host && (
                        <button
                          className="text-button"
                          onClick={() => emit("bot", i)}
                        >
                          Remover
                        </button>
                      )}
                      {p && i !== view.mySeat && view.host && !p.bot && (
                        <button
                          className="text-button"
                          onClick={() => emit("kick", i)}
                        >
                          Expulsar
                        </button>
                      )}
                      {!p && view.mySeat !== null && (
                        <button
                          className="text-button"
                          onClick={() => emit("seat", i)}
                        >
                          Sentar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {view.host && (
                  <button
                    className="primary big"
                    disabled={view.gameType === "blackjack" ? view.players.every((p) => !p) : view.gameType === "poker" || view.gameType === "cacheta" ? view.players.filter(Boolean).length < 2 : new Set(view.players.flatMap((player, seat) => player ? [seat % 2] : [])).size < 2}
                    onClick={() => emit("start")}
                  >
                    Começar partida
                  </button>
                )}
                <button className="subtle" onClick={() => emit("leave")}>
                  Sair da sala
                </button>
              </section>
              <aside className="lobby-aside">
                <h2>Configuração da partida</h2>
                <div className="detail">
                  <span>Variante</span>
                  <strong>{view.gameType === "cacheta" ? "Cacheta" : view.gameType === "blackjack" ? "Blackjack" : view.gameType === "poker" ? "Texas Hold’em" : `Truco ${view.config.variant === "paulista" ? "Paulista" : "Mineiro"}`}</strong>
                </div>
                <div className="detail">
                  <span>Formato</span>
                  <strong>
                    {view.gameType !== "truco" ? `${view.config.seats} lugares` : `${view.config.seats / 2}x${view.config.seats / 2}`}
                  </strong>
                </div>
                {view.gameType === "cacheta" ? <p>Nove cartas, curinga pela vira e uma mão por partida. Quem formar os jogos e bater vence.</p> : view.gameType === "blackjack" ? <>
                  <div className="detail"><span>Pilha inicial</span><strong>{view.config.blackjack?.startingStack.toLocaleString("pt-BR")}</strong></div>
                  <div className="detail"><span>Apostas</span><strong>{view.config.blackjack?.minBet.toLocaleString("pt-BR")}–{view.config.blackjack?.maxBet.toLocaleString("pt-BR")}</strong></div>
                  <p>Dealer para no 17. Blackjack paga 3:2. Cada decisão tem 60 segundos.</p>
                </> : view.gameType === "poker" ? <>
                  <div className="detail"><span>Pilha inicial</span><strong>{view.config.poker?.startingStack.toLocaleString("pt-BR")} fichas</strong></div>
                  <div className="detail"><span>Blinds iniciais</span><strong>{view.config.poker?.smallBlind.toLocaleString("pt-BR")}/{view.config.poker?.bigBlind.toLocaleString("pt-BR")}</strong></div>
                  <div className="detail"><span>Nível de blinds</span><strong>{view.config.poker?.levelMinutes} minutos</strong></div>
                  <p>Torneio gratuito, sem recompras. O botão e os blinds avançam a cada mão.</p>
                </> : <>
                  <div className="detail"><span>Vitória</span><strong>{view.config.target} pontos</strong></div>
                  <div className="detail"><span>Tempo por jogada</span><strong>{view.config.turnSeconds ? `${view.config.turnSeconds}s` : "Sem limite"}</strong></div>
                  <p>Os times se alternam ao redor da mesa. O anfitrião pode completar os assentos com bots.</p>
                </>}
              </aside>
            </div>
          </motion.main>
        ) : view.gameType === "cacheta" ? (
          <CachetaTable view={view} chat={chat} onAction={(action) => emit("cachetaAction", action)} onRematch={() => emit("rematch")} onLeave={() => emit("leave")} onChatChange={setChat} onChat={(message) => { emit("chat", message); setChat(""); }} />
        ) : view.gameType === "poker" ? (
          <PokerTable
            view={view}
            chat={chat}
            onAction={(action) => emit("pokerAction", action)}
            onLeave={() => emit("leave")}
            onChatChange={setChat}
            onChat={(message) => { emit("chat", message); setChat(""); }}
            onReact={(reaction) => emit("react", reaction)}
          />
        ) : view.gameType === "blackjack" ? (
          <BlackjackTable view={view} chat={chat} onAction={(action) => emit("blackjackAction", action)} onLeave={() => emit("leave")} onChatChange={setChat} onChat={(message) => { emit("chat", message); setChat(""); }} onReact={(reaction) => emit("react", reaction)} />
        ) : (
          <motion.main
            key="game"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="game-layout"
          >
            <div className="scorebar">
              <div className="score-team blue">
                <span>TIME AZUL</span>
                <strong>{view.scores[0]}</strong>
              </div>
              <div className="score-center">
                <span>MÃO {view.handNumber}</span>
                <strong>
                  {view.stake} {view.stake === 1 ? "PONTO" : "PONTOS"}
                </strong>
                <small>
                  {view.config.variant === "paulista" ? "PAULISTA" : "MINEIRO"}
                </small>
              </div>
              <div className="score-team red">
                <span>TIME VERMELHO</span>
                <strong>{view.scores[1]}</strong>
              </div>
            </div>
            <div className="game-main">
              <section className="table-zone">
                <div className="table-wrap">
                  <div className="table-felt">
                    <div className="table-inner">
                      <div className="table-mark">
                        TRUCO <span>♠</span>
                      </div>
                      {view.vira && (
                        <motion.div
                          className="vira"
                          key={view.handNumber}
                          initial={{ rotateY: 180, opacity: 0 }}
                          animate={{ rotateY: 0, opacity: 1 }}
                          transition={{ duration: 0.6 }}
                        >
                          <small>VIRA</small>
                          <CardFace card={view.vira} small />
                        </motion.div>
                      )}
                      <div className="trick-display">
                        <div className="played-cards">
                          <AnimatePresence mode="popLayout">
                            {displayPlays.map((p, i) => (
                              <motion.div
                                key={`${view.handNumber}-${completedTrick ? view.tricks.length - 1 : view.tricks.length}-${p.seat}`}
                                initial={{ scale: 0.5, opacity: 0, y: 70 }}
                                animate={{ scale: 1, opacity: 1, y: 0 }}
                                exit={{ scale: 0.72, opacity: 0, y: -35 }}
                                transition={{ type: "spring", stiffness: 260 }}
                              >
                                <CardFace
                                  card={p.card}
                                  back={p.covered}
                                  small
                                />
                                <small>{view.players[p.seat]?.name}</small>
                              </motion.div>
                            ))}
                          </AnimatePresence>
                        </div>
                        {completedTrick && (
                          <div
                            className={`round-result ${completedTrick.winner === null ? "draw" : completedTrick.winner === 0 ? "blue" : "red"}`}
                            role="status"
                          >
                            {completedTrick.winner === null
                              ? "Rodada empatada"
                              : `Rodada do Time ${teamName(completedTrick.winner)}`}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  {view.players.map((p, seat) => {
                    if (!p) return null;
                    const relative =
                      view.mySeat === null
                        ? seat
                        : (seat - view.mySeat + view.config.seats) %
                          view.config.seats;
                    const angle = 90 + (relative * 360) / view.config.seats;
                    const x = 50 + 36 * Math.cos((angle * Math.PI) / 180);
                    const y = 50 + 43 * Math.sin((angle * Math.PI) / 180);
                    return (
                      <div
                        key={seat}
                        className={`table-player team-${colors[seat % 2]} ${view.turn === seat && view.phase === "playing" ? "active" : ""} ${seat === view.mySeat ? "me" : ""}`}
                        style={{ left: `${x}%`, top: `${y}%` }}
                      >
                        <div className="avatar">
                          {p.bot ? "♟" : p.name[0]?.toUpperCase()}
                        </div>
                        <div className="table-player-name">
                          {p.name}
                          {seat === view.mySeat ? " · você" : ""}
                        </div>
                        {view.turn === seat && view.phase === "playing" && (
                          <div className="turn-tag">NA VEZ</div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="round-strip">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className={`round-pill ${view.tricks[i]?.winner === 0 ? "blue-win" : view.tricks[i]?.winner === 1 ? "red-win" : ""}`}
                    >
                      <small>RODADA {i + 1}</small>
                      <strong>
                        {view.tricks[i]
                          ? view.tricks[i].winner === null
                            ? "Empate"
                            : `Time ${teamName(view.tricks[i].winner!)}`
                          : "—"}
                      </strong>
                    </div>
                  ))}
                </div>
                <AnimatePresence>
                  {roundImpact && (
                    <motion.div
                      key={roundImpact.id}
                      className={`round-impact ${roundImpact.team === null ? "draw" : roundImpact.team === 0 ? "blue" : "red"}`}
                      initial={{ opacity: 0, scale: 0.55, y: 24, rotate: -4 }}
                      animate={{ opacity: 1, scale: 1, y: 0, rotate: 0 }}
                      exit={{ opacity: 0, scale: 1.3, y: -24 }}
                      transition={{
                        type: "spring",
                        stiffness: 230,
                        damping: 16,
                      }}
                    >
                      {roundImpact.team === null
                        ? "EMBUCHOU!"
                        : `RODADA DO TIME ${teamName(roundImpact.team).toUpperCase()}!`}
                    </motion.div>
                  )}
                </AnimatePresence>
                <div className="hand-zone">
                  <div className="turn-copy">
                    {view.phase === "finished"
                      ? `Time ${teamName(view.winner!)} venceu a partida!`
                      : view.phase === "special"
                        ? `Mão especial: Time ${teamName(view.specialTeam!)} decide`
                        : view.phase === "bet"
                          ? `Aposta de ${view.bet?.proposed} pontos`
                          : view.phase === "handOver"
                            ? "Próxima mão em instantes…"
                            : isMyTurn
                              ? "Sua vez de jogar"
                              : `Vez de ${view.players[view.turn]?.name || "outro jogador"}`}
                    {remaining > 0 && (
                      <span className="timer">{remaining}s</span>
                    )}
                  </div>
                  <div
                    className={`my-hand ${!touchInput && !handHovered && !handFocused && !view.iron ? "concealed" : ""}`}
                    tabIndex={touchInput ? undefined : 0}
                    aria-label={
                      touchInput
                        ? "Sua mão"
                        : "Sua mão; passe o mouse ou use Tab para revelar"
                    }
                    onMouseEnter={() => !touchInput && setHandHovered(true)}
                    onMouseLeave={() => !touchInput && setHandHovered(false)}
                    onFocusCapture={() => !touchInput && setHandFocused(true)}
                    onBlurCapture={(event) => {
                      if (
                        !event.currentTarget.contains(
                          event.relatedTarget as Node | null,
                        )
                      )
                        setHandFocused(false);
                    }}
                  >
                    {view.hand.map((card, i) => (
                      <motion.div
                        key={card?.id || i}
                        initial={{ opacity: 0, y: 70, rotate: -8 + i * 8 }}
                        animate={{ opacity: 1, y: 0, rotate: (i - 1) * 5 }}
                        transition={{ delay: i * 0.08 }}
                        drag="y"
                        dragListener={!!isMyTurn}
                        dragConstraints={{ top: -140, bottom: 0 }}
                        dragSnapToOrigin
                        onDragEnd={(_, info) => {
                          if (isMyTurn && info.offset.y < -65) {
                            draggedAt.current = Date.now();
                            act({
                              type: "play",
                              cardId: view.iron ? String(i) : card!.id,
                              covered,
                            });
                          }
                        }}
                      >
                        <CardFace
                          card={card}
                          back={
                            view.iron ||
                            (!touchInput && !handHovered && !handFocused)
                          }
                          highlighted={
                            !!card &&
                            view.config.variant === "paulista" &&
                            !!view.vira &&
                            nextRank(view.vira.rank) === card.rank
                          }
                          disabled={!isMyTurn}
                          onClick={() => {
                            if (Date.now() - draggedAt.current > 300)
                              act({
                                type: "play",
                                cardId: view.iron ? String(i) : card!.id,
                                covered,
                              });
                          }}
                        />
                      </motion.div>
                    ))}
                  </div>
                  <div className="game-actions">
                    {canBet && (
                      <button
                        className="truco-button"
                        onClick={() => act({ type: "bet" })}
                      >
                        TRUCO!
                      </button>
                    )}
                    {isResponder && (
                      <>
                        <button
                          className="primary"
                          onClick={() =>
                            act({ type: "answer", choice: "accept" })
                          }
                        >
                          Aceito
                        </button>
                        <button
                          className="secondary"
                          onClick={() => act({ type: "answer", choice: "run" })}
                        >
                          Corro
                        </button>
                        {view.bet && view.bet.proposed < 12 && (
                          <button
                            className="truco-button"
                            onClick={() =>
                              act({ type: "answer", choice: "raise" })
                            }
                          >
                            Aumentar!
                          </button>
                        )}
                      </>
                    )}
                    {specialResponder && (
                      <>
                        <button
                          className="primary"
                          onClick={() => act({ type: "special", play: true })}
                        >
                          Jogar a mão
                        </button>
                        <button
                          className="secondary"
                          onClick={() => act({ type: "special", play: false })}
                        >
                          Correr
                        </button>
                      </>
                    )}
                    {view.phase === "playing" &&
                      view.config.rules.covered &&
                      view.tricks.length > 0 && (
                        <label className="cover-toggle">
                          <input
                            type="checkbox"
                            checked={covered}
                            onChange={(e) => setCovered(e.target.checked)}
                          />{" "}
                          Jogar encoberta
                        </label>
                      )}
                    {view.phase === "finished" && view.host && (
                      <button
                        className="primary big"
                        onClick={() => emit("rematch")}
                      >
                        Revanche
                      </button>
                    )}
                  </div>
                  {view.partnerHands.length > 0 && (
                    <div className="partner-hands">
                      <small>CARTAS DOS PARCEIROS</small>
                      {view.partnerHands.map((h) => (
                        <div key={h.seat}>
                          {view.players[h.seat]?.name}:{" "}
                          {h.cards
                            .map((c) => `${c.rank}${glyph[c.suit]}`)
                            .join(" · ")}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
              <aside className="side-panel">
                <div className="side-title">
                  <h2>Mesa ao vivo</h2>
                  <button onClick={() => setHelp(true)}>Ajuda</button>
                </div>
                <div className="event-log">
                  {[...view.log]
                    .reverse()
                    .slice(0, 8)
                    .map((item, i) => (
                      <div key={i} className="log-line">
                        <span className="log-dot" />
                        {item}
                      </div>
                    ))}
                </div>
                <div className="chat-area">
                  <h3>Conversa da mesa</h3>
                  <div className="messages">
                    {view.messages.map((m, i) => (
                      <div key={i} className="message">
                        <strong>{m.name}</strong>
                        <span>{m.text}</span>
                      </div>
                    ))}
                  </div>
                  <div className="reactions">
                    {[
                      "👏",
                      "🔥",
                      "😎",
                      "Truco!",
                      "Vamos que vamos!",
                      "Corre!",
                    ].map((r) => (
                      <button key={r} onClick={() => emit("react", r)}>
                        {r}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      emit("chat", chat);
                      setChat("");
                    }}
                  >
                    <input
                      aria-label="Mensagem"
                      placeholder={
                        view.config.rules.blockChat &&
                        !["handOver", "finished"].includes(view.phase)
                          ? "Chat pausado durante a mão"
                          : "Escreva uma mensagem…"
                      }
                      disabled={
                        view.config.rules.blockChat &&
                        !["handOver", "finished"].includes(view.phase)
                      }
                      value={chat}
                      onChange={(e) => setChat(e.target.value)}
                    />
                    <button aria-label="Enviar mensagem">Enviar</button>
                  </form>
                </div>
                <button className="subtle" onClick={() => emit("leave")}>
                  Sair da sala
                </button>
              </aside>
            </div>
            <AnimatePresence>
              {impact && (
                <motion.div
                  key={impact}
                  className="impact"
                  data-team={impactTeam === 0 ? "blue" : "red"}
                  initial={{ opacity: 0, scale: 0.3, rotate: -12 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 1.8 }}
                  transition={{ duration: 0.45 }}
                >
                  {impact}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.main>
        )}
      </AnimatePresence>
      {view?.phase === "finished" && (
        <div className="confetti" aria-hidden="true">
          {Array.from({ length: 35 }, (_, i) => (
            <span
              key={i}
              style={{
                left: `${(i * 37) % 100}%`,
                animationDelay: `${((i * 13) % 20) / 10}s`,
                background: ["#e3bc75", "#7ac2ee", "#ef8589", "#b3e1b9"][i % 4],
              }}
            />
          ))}
        </div>
      )}
      {creating && (
        <div className="modal-backdrop" onClick={() => setCreating(false)}>
          <section
            className="modal create-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="close" onClick={() => setCreating(false)}>
              ×
            </button>
            <div className="eyebrow">NOVA SALA</div>
            <h2>Monte a sua partida.</h2>
            <div className="form-grid">
              <label>
                Jogo
                <select
                  value={config.gameType === "poker" ? "poker" : config.gameType === "blackjack" ? "blackjack" : config.gameType === "cacheta" ? "cacheta" : config.variant}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "poker") setConfig({ ...config, seats: config.seats < 2 ? 2 : config.seats, gameType: "poker", poker: config.poker ?? { startingStack: 10000, smallBlind: 50, bigBlind: 100, levelMinutes: 10 } });
                    else if (value === "blackjack") setConfig({ ...config, seats: 1, gameType: "blackjack", blackjack: config.blackjack ?? { startingStack: 10000, minBet: 10, maxBet: 1000 } });
                    else if (value === "cacheta") setConfig({ ...config, seats: 4, gameType: "cacheta", turnSeconds: 0 });
                    else { const variant = value as Config["variant"]; setConfig({ ...config, seats: [2, 4, 6].includes(config.seats) ? config.seats : 4, gameType: "truco", variant, rules: defaultRules(variant) }); }
                  }}
                >
                  <option value="paulista">Truco Paulista</option>
                  <option value="mineiro">Truco Mineiro</option>
                  <option value="poker">Poker · Texas Hold’em</option>
                  <option value="blackjack">Blackjack · 21</option>
                  <option value="cacheta">Cacheta</option>
                </select>
              </label>
              <label>
                Formato
                <select
                  value={config.seats}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      seats: Number(e.target.value) as Config["seats"],
                    })
                  }
                >
                  {config.gameType === "blackjack" && <option value={1}>1 jogador</option>}
                  <option value={2}>{config.gameType !== "truco" ? "2 jogadores" : "1x1 · 2 jogadores"}</option>
                  {config.gameType === "poker" ? [3, 4, 5, 6, 7, 8, 9].map((count) => <option key={count} value={count}>{count} jogadores</option>) : config.gameType === "blackjack" ? [3, 4, 5, 6, 7].map((count) => <option key={count} value={count}>{count} jogadores</option>) : config.gameType === "cacheta" ? [3, 4, 5].map((count) => <option key={count} value={count}>{count} jogadores</option>) : <><option value={4}>2x2 · 4 jogadores</option><option value={6}>3x3 · 6 jogadores</option></>}
                </select>
              </label>
              {config.gameType === "cacheta" ? <p>Uma mão por partida. Nove cartas, curinga pela vira, sem vidas ou fichas.</p> : config.gameType === "blackjack" ? <>
                <label>Pilha inicial<input type="number" min={100} max={1000000} step={100} value={config.blackjack?.startingStack ?? 10000} onChange={(e) => setConfig({ ...config, blackjack: { ...config.blackjack!, startingStack: Number(e.target.value) } })}/></label>
                <label>Aposta mínima<input type="number" min={1} value={config.blackjack?.minBet ?? 10} onChange={(e) => setConfig({ ...config, blackjack: { ...config.blackjack!, minBet: Number(e.target.value) } })}/></label>
                <label>Aposta máxima<input type="number" min={1} value={config.blackjack?.maxBet ?? 1000} onChange={(e) => setConfig({ ...config, blackjack: { ...config.blackjack!, maxBet: Number(e.target.value) } })}/></label>
              </> : config.gameType === "poker" ? <>
                <label>Pilha inicial de fichas<input type="number" min={100} max={1000000} step={100} value={config.poker?.startingStack ?? 10000} onChange={(e) => setConfig({ ...config, poker: { ...config.poker!, startingStack: Number(e.target.value) } })} /></label>
                <label>Small blind<input type="number" min={1} max={100000} value={config.poker?.smallBlind ?? 50} onChange={(e) => setConfig({ ...config, poker: { ...config.poker!, smallBlind: Number(e.target.value) } })} /></label>
                <label>Big blind<input type="number" min={2} max={200000} value={config.poker?.bigBlind ?? 100} onChange={(e) => setConfig({ ...config, poker: { ...config.poker!, bigBlind: Number(e.target.value) } })} /></label>
                <label>Duração de cada nível<select value={config.poker?.levelMinutes ?? 10} onChange={(e) => setConfig({ ...config, poker: { ...config.poker!, levelMinutes: Number(e.target.value) } })}><option value={5}>5 minutos</option><option value={10}>10 minutos</option><option value={15}>15 minutos</option><option value={20}>20 minutos</option><option value={30}>30 minutos</option></select></label>
              </> : <>
              <label>
                Pontos para vencer
                <input
                  type="number"
                  min={6}
                  max={99}
                  value={config.target}
                  onChange={(e) =>
                    setConfig({ ...config, target: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Tempo por jogada
                <select
                  value={config.turnSeconds}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      turnSeconds: Number(
                        e.target.value,
                      ) as Config["turnSeconds"],
                    })
                  }
                >
                  <option value={0}>Sem limite</option>
                  <option value={30}>30 segundos</option>
                  <option value={60}>60 segundos</option>
                </select>
              </label>
              </>}
            </div>
            {config.gameType === "truco" && <>
            <h3>Regras da casa</h3>
            <div className="rules-grid">
              {(
                [
                  ["covered", "Permitir carta encoberta"],
                  ["iron", "Mão de ferro"],
                  ["blockChat", "Bloquear chat durante a mão"],
                  ["partnerHand", "Ver cartas do parceiro na mão especial"],
                  ["training", "Treino sem pontuação"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="check">
                  <input
                    type="checkbox"
                    checked={config.rules[key]}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        rules: { ...config.rules, [key]: e.target.checked },
                      })
                    }
                  />
                  {label}
                </label>
              ))}
              <label>
                Três empates
                <select
                  value={config.rules.allTie}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      rules: {
                        ...config.rules,
                        allTie: e.target.value as "none" | "leader",
                      },
                    })
                  }
                >
                  <option value="none">Ninguém pontua</option>
                  <option value="leader">Ganha quem foi mão</option>
                </select>
              </label>
              <label>
                Resposta ao truco
                <select
                  value={config.rules.response}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      rules: {
                        ...config.rules,
                        response: e.target.value as "team" | "turn",
                      },
                    })
                  }
                >
                  <option value="team">Qualquer adversário</option>
                  <option value="turn">Só o próximo jogador</option>
                </select>
              </label>
              {config.variant === "mineiro" && (
                <label>
                  Mão especial aos
                  <input
                    type="number"
                    min={1}
                    max={config.target - 1}
                    value={config.rules.maoEspecialNoPontoN}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        rules: {
                          ...config.rules,
                          maoEspecialNoPontoN: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
              )}
            </div>
            </>}
            <button className="primary big" onClick={create}>
              Criar sala
            </button>
          </section>
        </div>
      )}
      {help && (
        <div className="modal-backdrop" onClick={() => setHelp(false)}>
          <section
            className="modal help-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="close" onClick={() => setHelp(false)}>
              ×
            </button>
            <div className="eyebrow">GUIA RÁPIDO</div>
            <h2>{(view?.gameType ?? config.gameType) === "cacheta" ? "Como jogar Cacheta" : (view?.gameType ?? config.gameType) === "blackjack" ? "Como jogar Blackjack" : (view?.gameType ?? config.gameType) === "poker" ? "Como jogar Texas Hold’em" : "Como jogar Truco"}</h2>
            {(view?.gameType ?? config.gameType) === "cacheta" ? <>
              <p>Cada jogador recebe nove cartas. Na sua vez, compre do monte ou do topo do descarte; depois escolha uma carta para descartar. Organize sua mão em trincas de valores iguais e naipes diferentes ou sequências do mesmo naipe.</p>
              <div className="help-columns"><div><h3>Curinga pela vira</h3><p>O valor seguinte à vira, nos dois naipes da mesma cor, substitui qualquer carta. É permitido usar vários curingas no mesmo jogo, desde que haja uma carta natural.</p></div><div><h3>Como vencer</h3><p>Após comprar, selecione a carta que sobrará e toque em Bater. Se as outras nove cartas formarem jogos válidos, você vence a partida. Não há vidas nem fichas.</p></div></div>
            </> : (view?.gameType ?? config.gameType) === "blackjack" ? <>
              <p>Faça uma aposta antes da distribuição. Seu objetivo é vencer o dealer sem ultrapassar 21. Ás vale 1 ou 11; figuras valem 10. Todos recebem duas cartas; a segunda carta do dealer fica escondida até o fim.</p>
              <div className="help-columns"><div><h3>Suas decisões</h3><p>Pedir compra uma carta; parar encerra sua mão. Dobrar acrescenta uma aposta igual e dá uma carta final. Dividir um par cria duas mãos com apostas iguais. Também há seguro quando o dealer mostra Ás e rendição na primeira decisão.</p></div><div><h3>Pagamentos</h3><p>Vitória comum paga 1:1, blackjack natural paga 3:2 e empate devolve a aposta. O dealer para no 17. Você tem 60 segundos para apostar ou agir e pode recarregar fichas grátis entre rodadas se o saldo ficar abaixo da aposta mínima.</p></div></div>
            </> : (view?.gameType ?? config.gameType) === "poker" ? <>
            <p>Cada jogador recebe duas cartas fechadas. A mesa abre o flop (três cartas), o turn e o river. Em cada etapa, os jogadores ativos podem desistir, passar, pagar, aumentar ou ir all-in. A melhor combinação de cinco cartas entre as suas duas e as cinco comunitárias vence o pote.</p>
            <div className="help-columns"><div><h3>Ordem das apostas</h3><p>Pré-flop, começa o jogador à esquerda do big blind. Depois do flop, começa o primeiro jogador ativo à esquerda do botão. No mano a mano, o botão é o small blind, age primeiro pré-flop e por último nas próximas etapas.</p></div><div><h3>Mãos e torneio</h3><p>Da mais forte para a mais fraca: straight flush, quadra, full house, flush, sequência, trinca, dois pares, par e carta alta. Empates dividem o pote. Todos começam com fichas iguais; os blinds sobem e não há recompras.</p></div></div>
            </> : <>
            <p>
              Cada jogador recebe 3 cartas. Uma rodada termina quando todos
              jogam uma carta. O time que vencer duas rodadas ganha a mão. Em
              empate, a primeira rodada vencida tem vantagem; três empates
              anulam a mão, salvo regra da casa.
            </p>
            <div className="help-columns">
              <div>
                <h3>Truco Paulista</h3>
                <p>
                  A carta virada define a manilha: o valor seguinte é o mais
                  forte. Entre as manilhas: paus, copas, espadas e ouros.
                  Aposta: 1 → 3 → 6 → 9 → 12. Aos 11 pontos, há decisão de jogar
                  ou correr. Em 11 a 11, mão de ferro.
                </p>
              </div>
              <div>
                <h3>Truco Mineiro</h3>
                <p>
                  Manilhas fixas: 4♣, 7♥, A♠, 7♦. Aposta padrão: 2 → 4 → 10 →
                  12. Aos 10 pontos, há mão especial. A escada pode variar por
                  região e é configurável no servidor.
                </p>
              </div>
            </div>
            </>}
            <p>
              <strong>Controles:</strong> {(view?.gameType ?? config.gameType) === "cacheta" ? "toque nas cartas para selecioná-las; arraste ou use as setas para organizar a mão." : (view?.gameType ?? config.gameType) === "blackjack" ? "use os botões da barra para apostar e agir." : (view?.gameType ?? config.gameType) === "poker" ? "use os botões de ação para apostar." : "teclas 1, 2 e 3 jogam cartas; T pede truco."} No celular, toque nos controles da mesa.
            </p>
            <label className="volume-label">
              Volume{" "}
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
              />
            </label>
          </section>
        </div>
      )}
      {error && (
        <div role="alert" className="toast">
          {error}
        </div>
      )}
    </div>
  );
}

export default App;
