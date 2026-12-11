import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { FPS_MAP_IDS, fpsMap, type FpsMapId, type FpsTeam } from "../../../../games/fps/shared/map";
import type { FpsChatMessage, FpsRoomConfig, FpsRoomSummary, FpsRoomView, FpsRosterEntry, FpsSnapshot, FpsTeamScore } from "../../../../games/fps/shared/types";
import { FPS_PRIMARIES, FPS_WEAPONS, FPS_DEFAULT_LOADOUT, normalizeLoadout, type FpsLoadout, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { FpsScene } from "./FpsScene";
import { FpsScoreboard, type FpsScoreboardRow } from "./FpsScoreboard";
import { NetClock } from "./netClock";
import { MapImage, MapShowcase, WeaponImage } from "./LobbyArt";
import { TEAM_COLOR, TEAM_NAME } from "./characterModel";
import { lockPointer } from "./pointerLock";
import { AK_SKINS, centimetersPer360, CROSSHAIR_COLORS, FPS_QUALITIES, loadFpsSettings, saveFpsSettings, type FpsCrosshairColor, type FpsSettings } from "./fpsSettings";
import "./fps.css";

type Props = { name: string; token: string; onExit: () => void; initialJoinCode?: string };
// Nasce com bots: criar a sala e clicar em iniciar precisa funcionar sem ajuste nenhum.
const defaults: FpsRoomConfig = { maxPlayers: 10, durationMinutes: 5, killLimit: 0, botCount: 3, botDifficulty: "medio", mapId: "duna" };

const MAP_BLURB: Record<FpsMapId, string> = {
  duna: "Meio, corredor longo, tÃºnel e duas plataformas",
  vila: "Vila de arenito: corredor longo com portÃ£o, portas no meio, tÃºnel e dois pÃ¡tios",
  mirante: "VÃ¡rios nÃ­veis: praÃ§a alta com Ã¡rvores, ruas baixas, escadas e tÃºneis",
};
const NO_SCORE: FpsTeamScore = { ct: 0, tr: 0 };

/** Feed de abates montado dos eventos `kill`: some depois de ~5 s, no mÃ¡ximo 5 linhas. */
type KillFeedItem = { id: number; killer: string; victim: string; weapon: FpsWeaponId; headshot: boolean; killerTeam: FpsTeam; victimTeam: FpsTeam; mine: boolean };
const KILL_FEED_MAX = 5;
const KILL_FEED_MS = 5400;

/** Silhuetas simples de cada arma, de perfil e apontando para a direita, em SVG inline. */
const WEAPON_PATHS: Record<FpsWeaponId, string> = {
  ak47: "M2 9h6l1-2h20l2 1h6v2h-6l-2 1h-6l-2 7h-4l1-7h-3l-2 3h-3l1-3H8l-6 2z",
  m4a1: "M2 9l7-1 1-2h3V5h8v1h9l1 2h6v2h-7l-1 1h-5l-2 7h-4l1-7h-4l-2 3h-3l1-3H9l-7 2z",
  awp: "M1 10l8-2 1-2h4V4h10v2h6l1 2h8v2h-9l-1 1h-6l-1 6h-4l1-6h-3l-2 3h-3l1-3h-3l-8 2z",
  shotgun: "M2 10l8-2h28v2H22v1h-8l-1 4h-3l1-4h-1z M14 11h7v1h-7z",
  knife: "M3 12c4-1 7-3 9-6h4l-1 3h20c-3 3-9 5-17 5h-4l-2 2H9l1-2H5z",
};
function WeaponIcon({ weapon }: { weapon: FpsWeaponId }) {
  return <svg className="fps-feed-weapon" viewBox="0 0 44 20" role="img" aria-label={FPS_WEAPONS[weapon]?.name ?? weapon}><path d={WEAPON_PATHS[weapon] ?? WEAPON_PATHS.ak47} fill="currentColor" /></svg>;
}
function HeadshotIcon() {
  return <svg className="fps-feed-headshot" viewBox="0 0 20 20" role="img" aria-label="Tiro na cabeÃ§a"><circle cx="10" cy="9" r="6" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M10 1v5M10 12v7M2 9h5M13 9h5" stroke="currentColor" strokeWidth="2" /></svg>;
}

/**
 * PedaÃ§o do HUD que depende do relÃ³gio (contagem, tempo, recarga). Redesenha sozinho a cada
 * 250 ms: o resto do FpsApp (e a cena 3D) nÃ£o re-renderiza por causa do relÃ³gio.
 */
function Ticker({ render, interval = 250 }: { render: () => ReactNode; interval?: number }) {
  const [, setTick] = useState(0);
  useEffect(() => { const timer = window.setInterval(() => setTick((value) => value + 1), interval); return () => window.clearInterval(timer); }, [interval]);
  return <>{render()}</>;
}

/** Foco num campo de texto (chat, cÃ³digo da sala): atalhos do jogo nÃ£o valem. */
const typingIn = (event: KeyboardEvent) => event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement;

const loadStoredLoadout = (): FpsLoadout => {
  try { return normalizeLoadout(JSON.parse(localStorage.getItem("fps-loadout") ?? "null")); }
  catch { return { ...FPS_DEFAULT_LOADOUT }; }
};

export default function FpsApp({ name, token, onExit, initialJoinCode }: Props) {
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [rooms, setRooms] = useState<FpsRoomSummary[]>([]);
  const [room, setRoom] = useState<FpsRoomView | null>(null);
  const [config, setConfig] = useState<FpsRoomConfig>(defaults);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [ping, setPing] = useState<number | null>(null);
  const [combat, setCombat] = useState<FpsSnapshot["combat"] | null>(null);
  const [combatEvent, setCombatEvent] = useState("");
  const [mobile, setMobile] = useState(() => matchMedia("(pointer: coarse)").matches);
  const [scoreboard, setScoreboard] = useState(false);
  const [livePlayers, setLivePlayers] = useState<FpsScoreboardRow[]>([]);
  // RelÃ³gio do servidor: alimentado pelos estados da sala e pelos snapshots (a cena usa o mesmo).
  const [clock] = useState(() => new NetClock());
  const roster = useRef<FpsRosterEntry[]>([]);
  const noticeTimer = useRef<number | undefined>(undefined);
  const damageTimer = useRef<number | undefined>(undefined);
  const myIdRef = useRef("");
  const [paused, setPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<FpsSettings>(loadFpsSettings);
  const [fps, setFps] = useState(0);
  const [renderScale, setRenderScale] = useState(1);
  const [chatMessages, setChatMessages] = useState<FpsChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState("");
  const [damageDirection, setDamageDirection] = useState<number | null>(null);
  const [loadout, setLoadout] = useState<FpsLoadout>(loadStoredLoadout);
  const [scopeLevel, setScopeLevel] = useState(0);
  const [killFeed, setKillFeed] = useState<KillFeedItem[]>([]);
  const feedTimers = useRef(new Set<number>());
  const [hurt, setHurt] = useState({ key: 0, strength: 0 });
  useEffect(() => () => { for (const timer of feedTimers.current) window.clearTimeout(timer); }, []);
  // Snapshots chegam 60 vezes por segundo; o HUD sÃ³ redesenha quando algo visÃ­vel mudou.
  const combatKey = useRef("");
  const playersKey = useRef("");

  useEffect(() => saveFpsSettings(settings), [settings]);
  useEffect(() => { try { localStorage.setItem("fps-loadout", JSON.stringify(loadout)); } catch { /* armazenamento desativado */ } }, [loadout]);
  useEffect(() => () => { window.clearTimeout(noticeTimer.current); window.clearTimeout(damageTimer.current); }, []);
  useEffect(() => {
    const down = (event: KeyboardEvent) => { if (event.code === "Tab" && room?.phase === "playing" && !typingIn(event)) { event.preventDefault(); setScoreboard(true); } };
    const up = (event: KeyboardEvent) => { if (event.code === "Tab") setScoreboard(false); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [room?.phase]);
  useEffect(() => {
    const query = matchMedia("(pointer: coarse)"); const update = () => setMobile(query.matches);
    query.addEventListener("change", update); return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const socket = io("/fps", { auth: { token }, transports: ["websocket", "polling"] }); socketRef.current = socket;
    // Sala escolhida na hub: entra uma vez, na primeira conexÃ£o.
    let pendingJoin = initialJoinCode;
    socket.on("connect", () => { setConnected(true); if (pendingJoin) { socket.emit("join", { code: pendingJoin, name }); pendingJoin = undefined; } }); socket.on("disconnect", () => setConnected(false));
    socket.on("rooms", setRooms);
    socket.on("state", (view: FpsRoomView) => { clock.observe(view.serverNow); myIdRef.current = view.myId; setRoom(view); });
    socket.on("left", () => setRoom(null));
    socket.on("chat", (message: FpsChatMessage) => setChatMessages((current) => [...current.slice(-5), message]));
    socket.on("errorMessage", (message: string) => setError(message));
    return () => { socket.disconnect(); socketRef.current = null; };
  }, [token, clock]);
  // Ctrl+W (agachar andando para frente) fecha a aba: durante a partida o navegador pergunta antes.
  useEffect(() => {
    if (room?.phase !== "playing" && room?.phase !== "countdown") return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [room?.phase]);
  useEffect(() => {
    if (room?.phase !== "playing" || !connected) return;
    const measure = () => { const start = performance.now(); socketRef.current?.timeout(1500).emit("latency", (failure: Error | null) => { if (!failure) setPing(Math.round(performance.now() - start)); }); };
    measure(); const timer = window.setInterval(measure, 2000); return () => window.clearInterval(timer);
  }, [room?.phase, connected]);
  // Manda o loadout escolhido assim que a arena abre, para valer jÃ¡ no primeiro respawn.
  useEffect(() => {
    if (room?.phase !== "countdown" && room?.phase !== "playing") return;
    socketRef.current?.emit("combat", { type: "loadout", ...loadout });
  }, [room?.phase, loadout]);

  // Morto, o mouse segue capturado pela cena, entÃ£o a arma se escolhe por teclado (1 a 4),
  // como o menu de compra do CS.
  useEffect(() => {
    if (combat?.alive !== false) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.code.startsWith("Digit") || typingIn(event)) return;
      const primary = FPS_PRIMARIES[Number(event.code.slice(5)) - 1];
      if (primary) setLoadout((current) => ({ ...current, primary }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [combat?.alive]);

  const send = (event: string, data?: unknown) => { setError(""); if (socketRef.current?.connected) socketRef.current.emit(event, data); else setError("Sem conexÃ£o com o servidor."); };
  const leave = () => { if (document.pointerLockElement) document.exitPointerLock(); send("leave"); setLocked(false); };
  const exit = () => { if (!room || !socketRef.current?.connected) { onExit(); return; } socketRef.current.timeout(1500).emit("leave", () => onExit()); };
  const resume = () => { setPaused(false); setLocked(true); const canvas = document.querySelector<HTMLCanvasElement>(".fps-canvas-host canvas"); if (canvas) void lockPointer(canvas, settings.rawInput); };
  const myPlayer = room?.players[room.myIndex];
  const myTeam: FpsTeam = myPlayer?.team ?? "ct";
  const map = fpsMap(room?.config.mapId ?? config.mapId);
  const teamScore = room?.match?.teamScore ?? NO_SCORE;

  const notice = (text: string) => {
    setCombatEvent(text);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setCombatEvent(""), 1600);
  };
  /** HUD a partir do snapshot: estado prÃ³prio, placar do Tab e os eventos que viram aviso na tela. */
  const handleCombat = useCallback((snapshot: FpsSnapshot) => {
    const myId = myIdRef.current;
    const { combat: next } = snapshot;
    const nextCombatKey = `${next.alive}|${next.health}|${next.armor}|${next.helmet}|${next.weapon}|${next.reloadUntil}|${next.ammo[next.weapon]?.magazine}|${next.ammo[next.weapon]?.reserve}`;
    if (nextCombatKey !== combatKey.current) { combatKey.current = nextCombatKey; setCombat(next); }
    if (snapshot.roster) roster.current = snapshot.roster;
    const live = new Map(snapshot.players.map((player) => [player.id, player]));
    const nextPlayersKey = roster.current.map((entry) => `${entry.id}:${entry.name}:${entry.kills}:${entry.deaths}:${entry.headshots}:${entry.hits}:${entry.shots}:${live.get(entry.id)?.alive}:${live.get(entry.id)?.weapon}`).join("|");
    if (nextPlayersKey !== playersKey.current) {
      playersKey.current = nextPlayersKey;
      setLivePlayers(roster.current.flatMap((entry) => { const player = live.get(entry.id); return player ? [{ ...entry, alive: player.alive, weapon: player.weapon }] : []; }));
    }
    for (const event of snapshot.events) {
      if (event.type === "hit" && event.victim === myId && !event.killed) {
        notice(event.headshot ? "TIRO NA CABEÃ‡A" : `VocÃª recebeu ${event.damage} de dano`);
        const mine = live.get(myId), attacker = live.get(event.shooter);
        if (mine && attacker) {
          const angle = Math.atan2(-(attacker.x - mine.x), -(attacker.z - mine.z)) - mine.yaw;
          setDamageDirection(angle * 180 / Math.PI);
          window.clearTimeout(damageTimer.current);
          damageTimer.current = window.setTimeout(() => setDamageDirection(null), 650);
        }
      }
      if (event.type === "hit" && event.victim === myId) setHurt((value) => ({ key: value.key + 1, strength: Math.min(1, .35 + event.damage / 60) }));
      if (event.type === "kill") {
        if (event.victim === myId) notice("VocÃª foi eliminado");
        // O abate do prÃ³prio tiro aparece no hitmarker (animaÃ§Ã£o de kill); aqui vai para o feed.
        const nameOf = (id: string) => roster.current.find((entry) => entry.id === id)?.name ?? "?";
        const item: KillFeedItem = {
          id: event.id, killer: nameOf(event.killer), victim: nameOf(event.victim), weapon: event.weapon, headshot: event.headshot,
          killerTeam: event.killerTeam, victimTeam: event.victimTeam, mine: event.killer === myId || event.victim === myId,
        };
        setKillFeed((current) => current.some((entry) => entry.id === item.id) ? current : [item, ...current].slice(0, KILL_FEED_MAX));
        const timer = window.setTimeout(() => { feedTimers.current.delete(timer); setKillFeed((current) => current.filter((entry) => entry.id !== item.id)); }, KILL_FEED_MS);
        feedTimers.current.add(timer);
      }
    }
  }, []);
  const onPause = useCallback(() => setPaused(true), []);
  const onFps = useCallback((value: number, scale: number) => { setFps(value); setRenderScale(scale); }, []);
  const onChatOpen = useCallback(() => setChatOpen(true), []);
  const onLockChange = useCallback((value: boolean) => { setLocked(value); if (value) setPaused(false); }, []);

  const renderPicker = (showKeys = false) => (
    <div className="fps-loadout">
      <div className="fps-loadout-group">
        <span>PRIMÃRIA</span>
        <div>{FPS_PRIMARIES.map((id, index) => (
          <button key={id} className={loadout.primary === id ? "selected" : ""} onClick={() => setLoadout({ ...loadout, primary: id })}>
            <WeaponImage id={id} className="fps-weapon-thumb" />
            <b>{FPS_WEAPONS[id].name}</b><small>{FPS_WEAPONS[id].pellets > 1 ? `${FPS_WEAPONS[id].pellets}Ã—${FPS_WEAPONS[id].damage}` : FPS_WEAPONS[id].damage} dano Â· {FPS_WEAPONS[id].magazine} balas</small>
            {showKeys && <kbd>{index + 1}</kbd>}
          </button>))}
        </div>
      </div>
      <p className="fps-loadout-note">Vale a partir do prÃ³ximo renascimento. Na partida: <kbd>1</kbd> arma, <kbd>2</kbd> ou <kbd>3</kbd> karambit.</p>
    </div>
  );

  const teamPicker = () => (
    <div className="fps-team-picker">{(["ct", "tr"] as const).map((side) => (
      <button key={side} className={`fps-team-${side}${myTeam === side ? " selected" : ""}`} onClick={() => send("team", side)}>
        <b>{side.toUpperCase()}</b><small>{TEAM_NAME[side]} Â· {room?.players.filter((player) => player.team === side).length ?? 0}</small>
      </button>))}
    </div>
  );

  /** Prazos do servidor contados no relÃ³gio do servidor (nunca com o Date.now() daqui). */
  const secondsUntil = (deadline: number | undefined) => deadline === undefined ? 0 : (deadline - clock.serverNow()) / 1000;
  const clockText = () => room?.phase === "countdown"
    ? `COMEÃ‡A EM ${Math.max(1, Math.ceil(secondsUntil(room.match?.countdownEndsAt)))}`
    : `${Math.max(0, Math.ceil(secondsUntil(room?.match?.endsAt)))}s`;

  return <main className={`fps-root ${room && room.phase !== "lobby" ? "fps-in-game" : ""}`}>
    {room && room.phase !== "lobby" && room.phase !== "finished" ? <>
      {mobile ? <div className="fps-mobile"><div className="fps-mark">âœ§</div><h1>FPS no computador</h1><p>Este modo usa teclado e mouse. Abra a sala em um computador para explorar o mapa.</p><button onClick={room.host ? () => send("returnLobby") : leave}>Voltar ao lobby</button></div> : <>
        <FpsScene key={settings.quality} socket={socketRef.current} myId={room.myId} clock={clock}
          mapId={room.config.mapId} myTeam={myTeam}
          enabled={room.phase === "playing"} paused={paused} settings={settings} loadout={loadout}
          onPause={onPause} onFps={onFps} onChatOpen={onChatOpen} onScope={setScopeLevel}
          onLockChange={onLockChange} onCombat={handleCombat} />

        {scopeLevel > 0 && <div className="fps-scope" aria-hidden="true"><i /><i /><span /></div>}
        {damageDirection !== null && <div className="fps-damage-indicator" style={{ "--damage-angle": `${damageDirection}deg` } as CSSProperties} aria-hidden="true">â—†</div>}

        {/* topo: relÃ³gio e placar, como no HUD do 1.6 */}
        <div className="fps-hud-top">
          <div className="fps-hud-clock"><small>{room.phase === "countdown" ? "PREPARE-SE" : "TEMPO"}</small><strong><Ticker render={clockText} /></strong></div>
          <div className="fps-team-strip">
            <span className={`fps-team-ct${myTeam === "ct" ? " mine" : ""}`}><i>CT</i><b>{teamScore.ct}</b></span>
            <em>{room.config.killLimit ? `atÃ© ${room.config.killLimit}` : "x"}</em>
            <span className={`fps-team-tr${myTeam === "tr" ? " mine" : ""}`}><b>{teamScore.tr}</b><i>TR</i></span>
          </div>
          <div className="fps-hud-session">
            <span>{map.name} Â· vocÃª Ã© <b style={{ color: TEAM_COLOR[myTeam] }}>{myTeam.toUpperCase()}</b></span>
            {settings.showStats && <span className="fps-hud-stats">{fps} FPS{renderScale < .999 ? ` Â· ${Math.round(renderScale * 100)}% res` : ""} Â· {ping ?? "â€”"} ms</span>}
            <button onClick={() => { setPaused(true); document.exitPointerLock(); }}>Pausar <kbd>Esc</kbd></button>
          </div>
        </div>

        {hurt.key > 0 && <div key={hurt.key} className="fps-hurt-vignette" style={{ "--hurt": hurt.strength } as CSSProperties} aria-hidden="true" />}
        <div className="fps-kill-feed" data-testid="fps-kill-feed">{killFeed.map((item) =>
          <div key={item.id} className={item.mine ? "mine" : undefined}>
            <span style={{ color: TEAM_COLOR[item.killerTeam] }}>{item.killer}</span>
            <WeaponIcon weapon={item.weapon} />
            {item.headshot && <HeadshotIcon />}
            <span style={{ color: TEAM_COLOR[item.victimTeam] }}>{item.victim}</span>
          </div>)}
        </div>
        <div className="fps-chat-feed">{chatMessages.map((message) => <div key={message.id}><b>{message.name}:</b> {message.text}</div>)}</div>
        {chatOpen && <form className="fps-chat-input" onSubmit={(event) => { event.preventDefault(); if (chatText.trim()) send("chat", chatText.trim()); setChatText(""); setChatOpen(false); }}>
          <input autoFocus maxLength={120} value={chatText} onChange={(event) => setChatText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { setChatOpen(false); setChatText(""); } }} placeholder="Mensagem para a salaâ€¦" />
          <button>Enviar</button></form>}

        {/* base: vida e kevlar Ã  esquerda, muniÃ§Ã£o Ã  direita */}
        <div className="fps-hud-bottom">
          <div className={`fps-vitals ${combat?.alive === false ? "fps-dead" : ""}`}>
            <div className="fps-vital"><span>âœš</span><strong>{combat?.health ?? 100}</strong></div>
            <div className="fps-vital fps-armor"><span>{combat?.helmet ? "â›¨" : "â›‰"}</span><strong>{combat?.armor ?? 100}</strong></div>
          </div>
          <div className="fps-hud-center-note"><Ticker interval={100} render={() => combat?.reloadUntil && secondsUntil(combat.reloadUntil) > 0 ? "RECARREGANDOâ€¦" : ""} /></div>
          <div className="fps-ammo" data-testid="fps-ammo">
            <strong>{combat ? combat.ammo[combat.weapon].magazine : "â€”"}</strong>
            <em>{combat ? combat.ammo[combat.weapon].reserve : "â€”"}</em>
            <small>{combat ? FPS_WEAPONS[combat.weapon].name : "CARREGANDO"}</small>
          </div>
        </div>
        <div className="fps-hud-keys">WASD mover <b>Â·</b> Shift andar em silÃªncio <b>Â·</b> Ctrl/C agachar <b>Â·</b> R recarregar <b>Â·</b> 1 arma Â· 2/3 faca <b>Â·</b> Tab placar</div>

        {combat?.alive === false && <div className="fps-death-overlay">
          <strong>ELIMINADO</strong>
          <span>Escolha seu equipamento para a prÃ³xima vida</span>
          {renderPicker(true)}
        </div>}
        {combatEvent && <div className="fps-combat-notice">{combatEvent}</div>}

        {paused && <div className="fps-pause-backdrop"><section className="fps-pause-menu">
          <div className="fps-eyebrow">PAUSA</div>
          <h2>Respire. A partida continua.</h2>
          {settingsOpen ? <>
            <div className="fps-crosshair-editor">
              <strong>Mouse Â· escala do CS:GO/CS2</strong>
              <label>Sensibilidade
                <input type="range" min="0.1" max="8" step="0.01" value={settings.sensitivity} onChange={(event) => setSettings({ ...settings, sensitivity: Number(event.target.value) })} />
                <input className="fps-number" type="number" min="0.1" max="10" step="0.01" value={settings.sensitivity}
                  onChange={(event) => { const value = Number(event.target.value); if (value >= 0.1 && value <= 10) setSettings({ ...settings, sensitivity: value }); }} />
              </label>
              <label>Com a luneta
                <input type="range" min="0.3" max="3" step="0.05" value={settings.zoomSensitivity} onChange={(event) => setSettings({ ...settings, zoomSensitivity: Number(event.target.value) })} />
                <small>{settings.zoomSensitivity.toFixed(2)}Ã—</small>
              </label>
              <label>DPI do mouse
                <input className="fps-number" type="number" min="100" max="32000" step="50" value={settings.dpi}
                  onChange={(event) => { const value = Math.round(Number(event.target.value)); if (value >= 100 && value <= 32000) setSettings({ ...settings, dpi: value }); }} />
                <small>{centimetersPer360(settings.sensitivity, settings.dpi).toFixed(1)} cm por volta Â· eDPI {Math.round(settings.sensitivity * settings.dpi)}</small>
              </label>
              <label className="fps-setting-check"><input type="checkbox" checked={settings.rawInput} onChange={(event) => setSettings({ ...settings, rawInput: event.target.checked })} /> Entrada bruta (ignora a aceleraÃ§Ã£o do Windows; vale ao recapturar o mouse)</label>
            </div>
            <label>Campo de visÃ£o <input type="range" min="65" max="110" value={settings.fov} onChange={(event) => setSettings({ ...settings, fov: Number(event.target.value) })} /><small>{settings.fov}Â°</small></label>
            <label>Volume <input type="range" min="0" max="1" step="0.05" value={settings.volume} onChange={(event) => setSettings({ ...settings, volume: Number(event.target.value) })} /></label>
            <div className="fps-crosshair-editor">
              <strong>Mira</strong>
              <div className="fps-swatches">{CROSSHAIR_COLORS.map((color) => (
                <button key={color} className={settings.crosshair.color === color ? "selected" : ""} style={{ background: color }}
                  aria-label={`Cor ${color}`} onClick={() => setSettings({ ...settings, crosshair: { ...settings.crosshair, color: color as FpsCrosshairColor } })} />))}
              </div>
              <label>Tamanho <input type="range" min="2" max="20" value={settings.crosshair.size} onChange={(event) => setSettings({ ...settings, crosshair: { ...settings.crosshair, size: Number(event.target.value) } })} /></label>
              <label>Espessura <input type="range" min="1" max="6" value={settings.crosshair.thickness} onChange={(event) => setSettings({ ...settings, crosshair: { ...settings.crosshair, thickness: Number(event.target.value) } })} /></label>
              <label>Abertura <input type="range" min="0" max="20" value={settings.crosshair.gap} onChange={(event) => setSettings({ ...settings, crosshair: { ...settings.crosshair, gap: Number(event.target.value) } })} /></label>
              <label className="fps-setting-check"><input type="checkbox" checked={settings.crosshair.dot} onChange={(event) => setSettings({ ...settings, crosshair: { ...settings.crosshair, dot: event.target.checked } })} /> Ponto central</label>
              <label className="fps-setting-check"><input type="checkbox" checked={settings.crosshair.dynamic} onChange={(event) => setSettings({ ...settings, crosshair: { ...settings.crosshair, dynamic: event.target.checked } })} /> Abrir conforme a imprecisÃ£o</label>
            </div>
            <div className="fps-crosshair-editor">
              <strong>Acabamento da AK</strong>
              <div className="fps-swatches">{AK_SKINS.map((skin) => (
                <button key={skin.id} className={settings.akSkin === skin.id ? "selected" : ""} style={{ background: skin.swatch }}
                  title={skin.label} aria-label={skin.label} onClick={() => setSettings({ ...settings, akSkin: skin.id })} />))}
              </div>
              <small>{AK_SKINS.find((skin) => skin.id === settings.akSkin)?.label}</small>
            </div>
            <div className="fps-crosshair-editor">
              <strong>Qualidade grÃ¡fica</strong>
              <div className="fps-quality-options">{FPS_QUALITIES.map((item) => (
                <button key={item.id} className={settings.quality === item.id ? "selected" : ""} onClick={() => setSettings({ ...settings, quality: item.id })}>{item.label}</button>))}
              </div>
              <small>A resoluÃ§Ã£o da cena se ajusta sozinha para manter o jogo fluido. "Desempenho" desliga o antisserrilhado e o Ã¡udio binaural.</small>
            </div>
            <label className="fps-setting-check"><input type="checkbox" checked={settings.announcer} onChange={(event) => setSettings({ ...settings, announcer: event.target.checked })} /> Voz de "Headshot!" ao matar com tiro na cabeÃ§a</label>
            <label className="fps-setting-check"><input type="checkbox" checked={settings.damageNumbers} onChange={(event) => setSettings({ ...settings, damageNumbers: event.target.checked })} /> NÃºmeros de dano no ponto do acerto</label>
            <label className="fps-setting-check"><input type="checkbox" checked={settings.showStats} onChange={(event) => setSettings({ ...settings, showStats: event.target.checked })} /> Mostrar FPS e ping</label>
            <button className="fps-secondary" onClick={() => setSettingsOpen(false)}>Voltar</button>
          </> : <>
            {renderPicker()}
            <button className="fps-primary" onClick={() => setSettingsOpen(true)}>ConfiguraÃ§Ãµes</button>
            <button className="fps-primary" onClick={resume}>Retomar partida</button>
            <button className="fps-secondary" onClick={room.host ? () => send("returnLobby") : leave}>{room.host ? "Voltar ao lobby" : "Sair da sala"}</button>
          </>}
        </section></div>}

        {room.phase === "countdown" && <div className="fps-countdown"><small>A PARTIDA COMEÃ‡A EM</small><strong><Ticker render={() => Math.max(1, Math.ceil(secondsUntil(room.match?.countdownEndsAt)))} /></strong></div>}
        {scoreboard && <Ticker render={() => <FpsScoreboard players={livePlayers} score={teamScore} myId={room.myId} mapName={map.name} clock={clockText()} killLimit={room.config.killLimit} />} />}
        {!locked && combat?.alive !== false && <div className="fps-lock-panel">
          <span>{map.name.toUpperCase()} Â· <b style={{ color: TEAM_COLOR[myTeam] }}>{TEAM_NAME[myTeam]}</b></span>
          <h1>Entre na arena.</h1>
          <p>Clique no cenÃ¡rio para capturar o mouse e comeÃ§ar.</p>
          <div className="fps-lock-keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd><small>+ mouse</small></div>
        </div>}
      </>}
    </> : room?.phase === "finished" ? <>
      <header className="fps-topbar"><button className="fps-back" onClick={exit}>â† Voltar aos jogos</button><div className="fps-topbrand"><span>âœ¦</span> ARENA <em>FPS</em></div><span className="fps-status fps-online">PARTIDA ENCERRADA</span></header>
      <section className="fps-results">
        <div className="fps-eyebrow">FIM DE JOGO Â· {room.config.durationMinutes} MINUTOS</div>
        <h1>{room.match?.result?.winningTeam ? <span style={{ color: TEAM_COLOR[room.match.result.winningTeam] }}>{TEAM_NAME[room.match.result.winningTeam]} venceram!</span> : "Empate na arena"}</h1>
        <p className="fps-result-score"><b style={{ color: TEAM_COLOR.ct }}>CT {room.match?.result?.teamScore.ct ?? 0}</b> Ã— <b style={{ color: TEAM_COLOR.tr }}>{room.match?.result?.teamScore.tr ?? 0} TR</b></p>
        <div className="fps-podium">{room.match?.result?.leaderboard.slice(0, 3).map((row, index) =>
          <div className={`fps-podium-card place-${index + 1}`} key={row.playerId} style={{ borderColor: TEAM_COLOR[row.team] }}><strong>{["1Âº", "2Âº", "3Âº"][index]}</strong><b>{row.name}</b><span>{row.team.toUpperCase()} Â· {row.kills} abates</span></div>)}
        </div>
        {room.match?.result?.winners.includes(room.myId) && <div className="fps-confetti" aria-hidden="true">{Array.from({ length: 24 }, (_, i) => <i key={i} style={{ left: `${(i * 41) % 100}%`, animationDelay: `${(i % 8) * .17}s`, background: ["#eac584", "#ff7568", "#6cceb4", "#e9edf0"][i % 4] }} />)}</div>}
        <div className="fps-result-table">
          <div className="fps-result-head"><span>JOGADOR</span><span>ABATES</span><span>MORTES</span><span>K/D</span><span>HEADSHOTS</span><span>PRECISÃƒO</span></div>
          {room.match?.result?.leaderboard.map((row, index) => <div className={index === 0 ? "fps-result-winner" : ""} key={row.playerId}>
            <b><i className="fps-team-dot" style={{ background: TEAM_COLOR[row.team] }} />{index + 1}. {row.name}{room.match?.result?.winners.includes(row.playerId) ? " Â· VENCEDOR" : ""}</b>
            <span>{row.kills}</span><span>{row.deaths}</span>
            <span>{row.deaths ? (row.kills / row.deaths).toFixed(2) : row.kills ? "âˆž" : "0.00"}</span>
            <span>{row.headshots}</span><span>{row.accuracy}%</span>
          </div>)}
        </div>
        <div className="fps-result-actions">
          {room.host && <button className="fps-primary" onClick={() => send("rematch")}>Revanche <span>â†»</span></button>}
          <button className="fps-secondary" onClick={room.host ? () => send("returnLobby") : leave}>{room.host ? "Voltar ao lobby" : "Sair da sala"}</button>
        </div>
      </section>
    </> : <>
      <header className="fps-topbar"><button className="fps-back" onClick={exit}>â† Voltar aos jogos</button><div className="fps-topbrand"><span>âœ§</span> ARENA <em>FPS</em></div><span className={`fps-status ${connected ? "fps-online" : ""}`}>{connected ? "Conectado Ã  rede local" : "Reconectandoâ€¦"}</span></header>
      {mobile && <div className="fps-mobile-banner">O modo FPS usa teclado e mouse. Para explorar a arena, abra esta sala em um computador.</div>}
      <div className="fps-lobby-shell">
        <section className="fps-intro">
          <div className="fps-eyebrow">MATA-MATA EM EQUIPE Â· CT Ã— TR</div>
          <h1>Uma arena para <em>entrar em aÃ§Ã£o.</em></h1>
          <p>Movimento com inÃ©rcia, controle de spray e tiro na cabeÃ§a decidindo o duelo. Crie uma sala, compartilhe o cÃ³digo e encontre os outros no mapa.</p>
          <div className="fps-feature-row"><span>â—ˆ CONTROLE DE SPRAY</span><span>â—ˆ KEVLAR E CAPACETE</span><span>â—ˆ SALAS NA LAN</span></div>
          <MapShowcase id={map.id} />
          <div className="fps-arsenal-preview">{[...FPS_PRIMARIES, "knife" as const].map((id) => <span key={id}><WeaponImage id={id} />{FPS_WEAPONS[id].name}</span>)}</div>
        </section>
        {!room ? <section className="fps-panel">
          <div className="fps-panel-label">SALAS FPS</div>
          <h2>Prepare sua partida</h2>
          <p className="fps-muted">Jogando como <strong>{name}</strong></p>
          <div className="fps-options">
            <label>DuraÃ§Ã£o da partida<select value={config.durationMinutes} onChange={(event) => setConfig({ ...config, durationMinutes: Number(event.target.value) as FpsRoomConfig["durationMinutes"] })}>{[3, 5, 10, 15].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutos</option>)}</select></label>
            <label>MÃ¡ximo de jogadores<select value={config.maxPlayers} onChange={(event) => setConfig({ ...config, maxPlayers: Number(event.target.value), botCount: Math.min(config.botCount, Number(event.target.value) - 1) })}>{Array.from({ length: 9 }, (_, i) => i + 2).map((count) => <option key={count}>{count}</option>)}</select></label>
          </div>
          <label className="fps-kill-limit">Limite de abates<select value={config.killLimit} onChange={(event) => setConfig({ ...config, killLimit: Number(event.target.value) as FpsRoomConfig["killLimit"] })}>{[[0, "Sem limite"], [10, "10 abates do time"], [20, "20 abates do time"], [30, "30 abates do time"], [40, "40 abates do time"]].map(([limit, label]) => <option key={limit} value={limit}>{label}</option>)}</select></label>
          <div className="fps-options fps-bot-options">
            <label>Completar com bots<select value={config.botCount} onChange={(event) => setConfig({ ...config, botCount: Number(event.target.value) })}>{Array.from({ length: config.maxPlayers }, (_, index) => index).map((count) => <option key={count} value={count}>{count === 0 ? "Sem bots" : `${count} ${count === 1 ? "bot" : "bots"}`}</option>)}</select></label>
            <label>Dificuldade<select value={config.botDifficulty} onChange={(event) => setConfig({ ...config, botDifficulty: event.target.value as FpsRoomConfig["botDifficulty"] })}><option value="facil">FÃ¡cil</option><option value="medio">MÃ©dio</option><option value="dificil">DifÃ­cil</option></select></label>
          </div>
          <div className="fps-map-list">{FPS_MAP_IDS.map((id, index) => (
            <button key={id} className={`fps-map-choice${config.mapId === id ? " selected" : ""}`} onClick={() => setConfig({ ...config, mapId: id })}>
              <MapImage id={id} className="fps-map-mini" /><span><strong>{fpsMap(id).name}</strong><small>{MAP_BLURB[id]}</small></span><b>MAPA {String(index + 1).padStart(2, "0")}</b>
            </button>))}
          </div>
          <div className="fps-loadout-inline"><strong>Seu equipamento</strong>{renderPicker()}</div>
          <button className="fps-primary" onClick={() => send("create", { name, config })}>Criar sala FPS <span>â†—</span></button>
          <div className="fps-divider">OU ENTRE COM CÃ“DIGO</div>
          <div className="fps-join"><input aria-label="CÃ³digo da sala FPS" maxLength={5} placeholder="CÃ“DIGO" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} /><button onClick={() => send("join", { code, name })}>Entrar</button></div>
          <div className="fps-room-list">
            <div className="fps-list-head"><strong>Salas abertas</strong><span>{rooms.length}</span></div>
            {rooms.length ? rooms.map((item) => <button key={item.code} onClick={() => send("join", { code: item.code, name })}><b>{item.code}</b><span>FPS Â· {fpsMap(item.mapId).name}</span><small>{item.occupied}/{item.maxPlayers}</small></button>) : <p>Nenhuma sala aberta. Crie a primeira.</p>}
          </div>
        </section> : <section className="fps-panel fps-waiting">
          <div className="fps-panel-label">SALA DE ESPERA Â· FPS</div>
          <h2>{map.name}</h2>
          <p className="fps-muted">Compartilhe o cÃ³digo com seus amigos na mesma rede.</p>
          <button className="fps-room-code" onClick={() => navigator.clipboard.writeText(room.code)} title="Copiar cÃ³digo"><small>CÃ“DIGO DA SALA</small><strong>{room.code}</strong><span>Copiar â†—</span></button>
          <div className="fps-list-head"><strong>Jogadores</strong><span>{room.players.length}/{room.config.maxPlayers}</span></div>
          <div className="fps-player-list">{room.players.map((player) => <div key={player.id}><i style={{ background: TEAM_COLOR[player.team] }} /><strong>{player.name}{player.id === room.myId ? " Â· vocÃª" : ""}</strong><span>{player.team.toUpperCase()} Â· {player.connected ? player.ready ? "Pronto" : "Aguardando" : "Desconectado"}</span></div>)}</div>
          <div className="fps-loadout-inline"><strong>Seu time</strong>{teamPicker()}</div>
          {room.host && <div className="fps-loadout-inline fps-room-config">
            <strong>Ajustes da sala</strong>
            <div className="fps-options fps-bot-options">
              <label>Completar com bots<select value={room.config.botCount} onChange={(event) => send("config", { botCount: Number(event.target.value) })}>{Array.from({ length: room.config.maxPlayers }, (_, index) => index).map((count) => <option key={count} value={count}>{count === 0 ? "Sem bots" : `${count} ${count === 1 ? "bot" : "bots"}`}</option>)}</select></label>
              <label>Dificuldade<select value={room.config.botDifficulty} onChange={(event) => send("config", { botDifficulty: event.target.value })}><option value="facil">FÃ¡cil</option><option value="medio">MÃ©dio</option><option value="dificil">DifÃ­cil</option></select></label>
            </div>
            <label className="fps-kill-limit">Mapa<select value={room.config.mapId} onChange={(event) => send("config", { mapId: event.target.value })}>{FPS_MAP_IDS.map((id) => <option key={id} value={id}>{fpsMap(id).name}</option>)}</select></label>
            <div className="fps-options">
              <label>DuraÃ§Ã£o<select value={room.config.durationMinutes} onChange={(event) => send("config", { durationMinutes: Number(event.target.value) })}>{[3, 5, 10, 15].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutos</option>)}</select></label>
              <label>Limite de abates<select value={room.config.killLimit} onChange={(event) => send("config", { killLimit: Number(event.target.value) })}>{[[0, "Sem limite"], [10, "10 abates do time"], [20, "20 abates do time"], [30, "30 abates do time"], [40, "40 abates do time"]].map(([limit, label]) => <option key={limit} value={limit}>{label}</option>)}</select></label>
            </div>
            <p className="fps-loadout-note">Os bots entram nas vagas que sobrarem, completando o time com menos gente. Para jogar sozinho, deixe pelo menos um.</p>
          </div>}
          <div className="fps-loadout-inline"><strong>Seu equipamento</strong>{renderPicker()}</div>
          {!room.host && <button className="fps-secondary" onClick={() => send("ready", !myPlayer?.ready)}>{myPlayer?.ready ? "Cancelar pronto" : "Estou pronto"}</button>}
          {room.host && <button className="fps-primary" onClick={() => send("start")}>Entrar na arena <span>â†’</span></button>}
          <p className="fps-note">O servidor controla posiÃ§Ãµes, tiros e dano. Seus movimentos aparecem imediatamente e os amigos sÃ£o suavizados pela rede local.</p>
          <button className="fps-text-button" onClick={leave}>Sair da sala</button>
        </section>}
      </div>
    </>}
    {error && <div className="fps-error" role="alert">{error}<button aria-label="Fechar aviso" onClick={() => setError("")}>Ã—</button></div>}
  </main>;
}
