import { useEffect, useRef, useState, type CSSProperties } from "react";
import { io, type Socket } from "socket.io-client";
import type { FpsChatMessage, FpsRoomConfig, FpsRoomSummary, FpsRoomView, FpsSnapshot, FpsSnapshotPlayer } from "../../../../games/fps/shared/types";
import { FpsScene } from "./FpsScene";
import { loadFpsSettings, saveFpsSettings, type FpsSettings } from "./fpsSettings";
import "./fps.css";

type Props = { name: string; token: string; onExit: () => void };
const defaults: FpsRoomConfig = { maxPlayers: 10, durationMinutes: 5, killLimit: 0, botCount: 0, botDifficulty: "medio", mapId: "patio" };

export default function FpsApp({ name, token, onExit }: Props) {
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
  const [now, setNow] = useState(Date.now());
  const [scoreboard, setScoreboard] = useState(false);
  const [livePlayers, setLivePlayers] = useState<FpsSnapshotPlayer[]>([]);
  const [paused, setPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<FpsSettings>(loadFpsSettings);
  const [fps, setFps] = useState(0);
  const [chatMessages, setChatMessages] = useState<FpsChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState("");
  const [damageDirection, setDamageDirection] = useState<number | null>(null);
  const lastCombatEvent = useRef("");
  useEffect(() => saveFpsSettings(settings), [settings]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 250); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    const down = (event: KeyboardEvent) => { if (event.code === "Tab" && room?.phase === "playing") { event.preventDefault(); setScoreboard(true); } };
    const up = (event: KeyboardEvent) => { if (event.code === "Tab") setScoreboard(false); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [room?.phase]);
  useEffect(() => {
    const query = matchMedia("(pointer: coarse)"); const update = () => setMobile(query.matches);
    query.addEventListener("change", update); return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const socket = io("/fps", { auth: { token }, transports: ["websocket", "polling"] }); socketRef.current = socket;
    socket.on("connect", () => setConnected(true)); socket.on("disconnect", () => setConnected(false));
    socket.on("rooms", setRooms); socket.on("state", setRoom); socket.on("left", () => setRoom(null));
    socket.on("chat", (message: FpsChatMessage) => setChatMessages((current) => [...current.slice(-5), message]));
    socket.on("errorMessage", (message: string) => setError(message));
    return () => { socket.disconnect(); socketRef.current = null; };
  }, [token]);
  useEffect(() => {
    if (room?.phase !== "playing" || !connected) return;
    const measure = () => { const start = performance.now(); socketRef.current?.timeout(1500).emit("latency", (error: Error | null) => { if (!error) setPing(Math.round(performance.now() - start)); }); };
    measure(); const timer = window.setInterval(measure, 2000); return () => window.clearInterval(timer);
  }, [room?.phase, connected]);
  const send = (event: string, data?: unknown) => { setError(""); if (socketRef.current?.connected) socketRef.current.emit(event, data); else setError("Sem conexão com o servidor."); };
  const leave = () => { if (document.pointerLockElement) document.exitPointerLock(); send("leave"); setLocked(false); };
  const exit = () => { if (!room || !socketRef.current?.connected) { onExit(); return; } socketRef.current.timeout(1500).emit("leave", () => onExit()); };
  const myPlayer = room?.players[room.myIndex];
  const handleCombat = (snapshot: FpsSnapshot) => {
    setCombat(snapshot.combat); setLivePlayers(snapshot.players);
    const event=snapshot.combat.event; if (!event) return;
    const eventKey=`${event.actorId}:${event.id}`; if(lastCombatEvent.current===eventKey)return; lastCombatEvent.current=eventKey;
    if(event.actorId!==room?.myId && ["death","headshot","hit"].includes(event.type)) {
      setCombatEvent(event.type==="death"?"Você foi eliminado":event.type==="headshot"?"TIRO NA CABEÇA":`Você recebeu ${event.damage} de dano`);
      const mine=snapshot.players.find((player)=>player.id===room?.myId); const attacker=snapshot.players.find((player)=>player.id===event.actorId);
      if(mine&&attacker){const angle=Math.atan2(-(attacker.x-mine.x),-(attacker.z-mine.z))-mine.yaw;setDamageDirection(angle*180/Math.PI);window.setTimeout(()=>setDamageDirection(null),650);}
    } else if(event.actorId===room?.myId && ["hit","headshot","kill"].includes(event.type)) setCombatEvent(event.type==="kill"?"ABATE":event.type==="headshot"?"TIRO NA CABEÇA":"ACERTO");
  };
  return <main className={`fps-root ${room && room.phase !== "lobby" ? "fps-in-game" : ""}`}>
    {room && room.phase !== "lobby" && room.phase !== "finished" ? <>
      {mobile ? <div className="fps-mobile"><div className="fps-mark">✧</div><h1>FPS no computador</h1><p>Este modo usa teclado e mouse. Abra a sala em um computador para explorar o mapa.</p><button onClick={room.host ? () => send("returnLobby") : leave}>Voltar ao lobby</button></div> : <>
        <FpsScene socket={socketRef.current} myId={room.myId} myIndex={room.myIndex} ping={ping} enabled={room.phase === "playing"} paused={paused} settings={settings} onPause={() => setPaused(true)} onFps={setFps} onChatOpen={() => setChatOpen(true)} onLockChange={(value) => { setLocked(value); if (value) setPaused(false); }} onCombat={handleCombat} />
        <div className={`fps-crosshair ${combatEvent === "ACERTO" || combatEvent === "TIRO NA CABEÇA" || combatEvent === "ABATE" ? "fps-hit" : ""}`} aria-hidden="true"><i /><i /><i /><i /></div>
        {damageDirection !== null && <div className="fps-damage-indicator" style={{ "--damage-angle": `${damageDirection}deg` } as CSSProperties} aria-hidden="true">◆</div>}
        <div className="fps-game-top"><div className="fps-game-brand"><span>FPS</span><strong>PÁTIO DE AREIA</strong><small>{room.players.filter((player) => player.connected).length} na arena · {ping === null ? "—" : `${ping} ms`}</small></div><div className="fps-game-actions"><span className="fps-match-clock">{room.phase === "countdown" ? `COMEÇA EM ${Math.max(1, Math.ceil(((room.match?.countdownEndsAt ?? now) - now) / 1000))}` : `TEMPO ${Math.max(0, Math.ceil(((room.match?.endsAt ?? now) - now) / 1000))}s`}</span><span className={connected ? "fps-online" : ""}>{connected ? "Conectado" : "Reconectando"}</span><button onClick={room.host ? () => send("returnLobby") : leave}>{room.host ? "Voltar ao lobby" : "Sair da sala"}</button></div></div>
        <div className="fps-performance">{settings.showStats && <span>{fps} FPS · {ping ?? "—"} ms</span>}<button onClick={() => { setPaused(true); document.exitPointerLock(); }}>Pausar <kbd>Esc</kbd></button></div>
        <div className="fps-leader-strip">{[...livePlayers].sort((a,b)=>b.kills-a.kills||a.deaths-b.deaths).slice(0,3).map((player,index)=><span key={player.id}><i>{index+1}</i>{player.name}<b>{player.kills}</b></span>)}</div>
        <div className="fps-kill-feed">{room.match?.feed.slice(0, 4).map((item) => <div key={item.id}>{item.actor} <b>eliminou</b> {item.target} <i>{item.weapon.toUpperCase()}</i> {item.headshot ? "✦ HS" : ""}</div>)}</div>
        <div className="fps-chat-feed">{chatMessages.map((message) => <div key={message.id}><b>{message.name}:</b> {message.text}</div>)}</div>
        {chatOpen && <form className="fps-chat-input" onSubmit={(event) => { event.preventDefault(); if (chatText.trim()) send("chat", chatText.trim()); setChatText(""); setChatOpen(false); }}><input autoFocus maxLength={120} value={chatText} onChange={(event) => setChatText(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { setChatOpen(false); setChatText(""); } }} placeholder="Mensagem para a sala…"/><button>Enviar</button></form>}
        <div className="fps-game-bottom"><div className={`fps-health ${combat?.alive===false?"fps-dead":""}`}><span>✚</span><strong>{combat?.health ?? 100}</strong><small>VIDA</small><em>{combat?.kills ?? 0} ABATES · {combat?.deaths ?? 0} MORTES</em></div><div className="fps-controls">WASD mover <b>·</b> Mouse atirar/olhar <b>·</b> Espaço pular <b>·</b> R recarregar <b>·</b> 1–5 trocar arma</div><div className="fps-stage-tag" data-testid="fps-ammo">{combat ? `${combat.ammo[combat.weapon].magazine} / ${combat.ammo[combat.weapon].reserve} · ${combat.weapon.toUpperCase()}` : "CARREGANDO"}</div></div>
        {combat?.alive===false && <div className="fps-death-overlay"><strong>ELIMINADO</strong><span>Você volta à arena em instantes</span></div>}
        {combatEvent && <div className="fps-combat-notice">{combatEvent}</div>}
        {paused && <div className="fps-pause-backdrop"><section className="fps-pause-menu"><div className="fps-eyebrow">PAUSA</div><h2>Respire. A partida continua.</h2>{settingsOpen ? <><label>Sensibilidade do mouse <input type="range" min="0.0005" max="0.006" step="0.0001" value={settings.sensitivity} onChange={(event) => setSettings({ ...settings, sensitivity: Number(event.target.value) })}/></label><label>Campo de visão <input type="range" min="65" max="100" value={settings.fov} onChange={(event) => setSettings({ ...settings, fov: Number(event.target.value) })}/><small>{settings.fov}°</small></label><label>Volume <input type="range" min="0" max="1" step="0.05" value={settings.volume} onChange={(event) => setSettings({ ...settings, volume: Number(event.target.value) })}/></label><label className="fps-setting-check"><input type="checkbox" checked={settings.showStats} onChange={(event) => setSettings({ ...settings, showStats: event.target.checked })}/> Mostrar FPS e ping</label><button className="fps-secondary" onClick={() => setSettingsOpen(false)}>Voltar</button></> : <><button className="fps-primary" onClick={() => setSettingsOpen(true)}>Configurações</button><button className="fps-primary" onClick={() => { setPaused(false); setLocked(true); void document.querySelector<HTMLCanvasElement>(".fps-canvas-host canvas")?.requestPointerLock(); }}>Retomar partida</button><button className="fps-secondary" onClick={room.host ? () => send("returnLobby") : leave}>{room.host ? "Voltar ao lobby" : "Sair da sala"}</button></>}</section></div>}
        {room.phase === "countdown" && <div className="fps-countdown"><small>A PARTIDA COMEÇA EM</small><strong>{Math.max(1, Math.ceil(((room.match?.countdownEndsAt ?? now) - now) / 1000))}</strong></div>}
        {scoreboard && <div className="fps-scoreboard"><h2>PLACAR DA PARTIDA</h2>{livePlayers.map((player) => <div key={player.id}><b>{player.name}{player.id === room.myId ? " · você" : ""}</b><span>{player.kills} abates · {player.deaths} mortes · {player.headshots} HS · {player.shots ? Math.round(player.hits / player.shots * 100) : 0}% precisão</span></div>)}<small>Tab para fechar</small></div>}
        {!locked && <div className="fps-lock-panel"><span>01 / EXPLORAÇÃO</span><h1>Entre no pátio.</h1><p>Clique no cenário para capturar o mouse e começar.</p><div className="fps-lock-keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd><small>+ mouse</small></div></div>}
      </>}
    </> : room?.phase === "finished" ? <>
      <header className="fps-topbar"><button className="fps-back" onClick={exit}>← Voltar aos jogos</button><div className="fps-topbrand"><span>✦</span> ARENA <em>FPS</em></div><span className="fps-status fps-online">PARTIDA ENCERRADA</span></header>
      <section className="fps-results"><div className="fps-eyebrow">FIM DE JOGO · {room.config.durationMinutes} MINUTOS</div><h1>{room.match?.result?.winners.length === 1 ? `${room.match.result.leaderboard.find((row) => row.playerId === room.match?.result?.winners[0])?.name} venceu!` : "Empate na arena"}</h1><p>Desempate: abates, mortes, tiros na cabeça.</p><div className="fps-podium">{room.match?.result?.leaderboard.slice(0,3).map((row,index)=><div className={`fps-podium-card place-${index+1}`} key={row.playerId}><strong>{["1º","2º","3º"][index]}</strong><b>{row.name}</b><span>{row.kills} abates</span></div>)}</div>{room.match?.result?.winners.includes(room.myId) && <div className="fps-confetti" aria-hidden="true">{Array.from({length:24},(_,i)=><i key={i} style={{left:`${(i*41)%100}%`,animationDelay:`${(i%8)*.17}s`,background:["#eac584","#ff7568","#6cceb4","#e9edf0"][i%4]}}/>)}</div>}<div className="fps-result-table"><div className="fps-result-head"><span>JOGADOR</span><span>ABATES</span><span>MORTES</span><span>K/D</span><span>HEADSHOTS</span><span>PRECISÃO</span></div>{room.match?.result?.leaderboard.map((row, index) => <div className={index === 0 ? "fps-result-winner" : ""} key={row.playerId}><b>{index + 1}. {row.name}{room.match?.result?.winners.includes(row.playerId) ? " · VENCEDOR" : ""}</b><span>{row.kills}</span><span>{row.deaths}</span><span>{row.deaths ? (row.kills/row.deaths).toFixed(2) : row.kills ? "∞" : "0.00"}</span><span>{row.headshots}</span><span>{row.accuracy}%</span></div>)}</div><div className="fps-result-actions">{room.host && <button className="fps-primary" onClick={() => send("rematch")}>Revanche <span>↻</span></button>}<button className="fps-secondary" onClick={room.host ? () => send("returnLobby") : leave}>{room.host ? "Voltar ao lobby" : "Sair da sala"}</button></div></section>
    </> : <>
      <header className="fps-topbar"><button className="fps-back" onClick={exit}>← Voltar aos jogos</button><div className="fps-topbrand"><span>✧</span> ARENA <em>FPS</em></div><span className={`fps-status ${connected ? "fps-online" : ""}`}>{connected ? "Conectado à rede local" : "Reconectando…"}</span></header>
      {mobile && <div className="fps-mobile-banner">O modo FPS usa teclado e mouse. Para explorar a arena, abra esta sala em um computador.</div>}
      <div className="fps-lobby-shell"><section className="fps-intro"><div className="fps-eyebrow">NOVO MODO · ETAPA 4</div><h1>Uma arena para <em>entrar em ação.</em></h1><p>Explore o mapa 3D com seus amigos em tempo real. Crie uma sala, compartilhe o código e encontre os outros jogadores no pátio.</p><div className="fps-feature-row"><span>◈ MAPA ORIGINAL</span><span>◈ SALAS NA LAN</span><span>◈ MOVIMENTO SINCRONIZADO</span></div><div className="fps-map-art" aria-hidden="true"><div className="fps-map-line a"/><div className="fps-map-line b"/><div className="fps-map-line c"/><div className="fps-map-block one"/><div className="fps-map-block two"/><div className="fps-map-block three"/><span>PÁTIO DE AREIA / 01</span><i>+</i></div></section>
      {!room ? <section className="fps-panel"><div className="fps-panel-label">SALAS FPS</div><h2>Prepare sua partida</h2><p className="fps-muted">Jogando como <strong>{name}</strong></p><div className="fps-options"><label>Duração da partida<select value={config.durationMinutes} onChange={(event) => setConfig({ ...config, durationMinutes: Number(event.target.value) as FpsRoomConfig["durationMinutes"] })}>{[3, 5, 10, 15].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutos</option>)}</select></label><label>Máximo de jogadores<select value={config.maxPlayers} onChange={(event) => setConfig({ ...config, maxPlayers: Number(event.target.value), botCount: Math.min(config.botCount, Number(event.target.value) - 1) })}>{Array.from({ length: 9 }, (_, i) => i + 2).map((count) => <option key={count}>{count}</option>)}</select></label></div><label className="fps-kill-limit">Limite de abates<select value={config.killLimit} onChange={(event) => setConfig({ ...config, killLimit: Number(event.target.value) as FpsRoomConfig["killLimit"] })}>{[[0,"Sem limite"],[10,"10 abates"],[20,"20 abates"],[30,"30 abates"],[40,"40 abates"]].map(([limit,label]) => <option key={limit} value={limit}>{label}</option>)}</select></label><div className="fps-options fps-bot-options"><label>Completar com bots<select value={config.botCount} onChange={(event) => setConfig({ ...config, botCount: Number(event.target.value) })}>{Array.from({length:config.maxPlayers},(_,index)=>index).map((count)=><option key={count} value={count}>{count===0?"Sem bots":`${count} ${count===1?"bot":"bots"}`}</option>)}</select></label><label>Dificuldade<select value={config.botDifficulty} onChange={(event) => setConfig({ ...config, botDifficulty: event.target.value as FpsRoomConfig["botDifficulty"] })}><option value="facil">Fácil</option><option value="medio">Médio</option><option value="dificil">Difícil</option></select></label></div><div className="fps-map-choice"><span className="fps-map-mini">✧</span><span><strong>Pátio de Areia</strong><small>Corredores, cobertura e quatro rotas</small></span><b>MAPA 01</b></div><button className="fps-primary" onClick={() => send("create", { name, config })}>Criar sala FPS <span>↗</span></button><div className="fps-divider">OU ENTRE COM CÓDIGO</div><div className="fps-join"><input aria-label="Código da sala FPS" maxLength={5} placeholder="CÓDIGO" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())}/><button onClick={() => send("join", { code, name })}>Entrar</button></div><div className="fps-room-list"><div className="fps-list-head"><strong>Salas abertas</strong><span>{rooms.length}</span></div>{rooms.length ? rooms.map((item) => <button key={item.code} onClick={() => send("join", { code: item.code, name })}><b>{item.code}</b><span>FPS · Pátio de Areia</span><small>{item.occupied}/{item.maxPlayers}</small></button>) : <p>Nenhuma sala aberta. Crie a primeira.</p>}</div></section> : <section className="fps-panel fps-waiting"><div className="fps-panel-label">SALA DE ESPERA · FPS</div><h2>Pátio de Areia</h2><p className="fps-muted">Compartilhe o código com seus amigos na mesma rede.</p><button className="fps-room-code" onClick={() => navigator.clipboard.writeText(room.code)} title="Copiar código"><small>CÓDIGO DA SALA</small><strong>{room.code}</strong><span>Copiar ↗</span></button><div className="fps-list-head"><strong>Jogadores</strong><span>{room.players.length}/{room.config.maxPlayers}</span></div><div className="fps-player-list">{room.players.map((player) => <div key={player.id}><i style={{ background: player.color }} /><strong>{player.name}{player.id === room.myId ? " · você" : ""}</strong><span>{player.connected ? player.ready ? "Pronto" : "Aguardando" : "Desconectado"}</span></div>)}</div>{!room.host && <button className="fps-secondary" onClick={() => send("ready", !myPlayer?.ready)}>{myPlayer?.ready ? "Cancelar pronto" : "Estou pronto"}</button>}{room.host && <button className="fps-primary" onClick={() => send("start")}>Entrar na arena <span>→</span></button>}<p className="fps-note">O servidor controla as posições. Seus movimentos aparecem imediatamente e os amigos são suavizados pela rede local.</p><button className="fps-text-button" onClick={leave}>Sair da sala</button></section>}</div>
    </>}
    {error && <div className="fps-error" role="alert">{error}<button aria-label="Fechar aviso" onClick={() => setError("")}>×</button></div>}
  </main>;
}
