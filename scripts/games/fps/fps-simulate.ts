import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { io, type Socket } from "socket.io-client";
import type { FpsRoomView, FpsSnapshot } from "../../../games/fps/shared/types.js";
import { fpsMap } from "../../../games/fps/shared/map.js";

// Limite derivado do mapa, para o script nao precisar ser editado quando a arena mudar.
const simMap = fpsMap(process.env.FPS_SIM_MAP ?? "duna");
const bound = simMap.halfSize + 2;

const port=39000+Math.floor(Math.random()*1000);const origin=`http://127.0.0.1:${port}`;
const requestedSeconds=Number(process.env.FPS_SIM_DURATION_SECONDS??process.argv.find((argument)=>argument.startsWith("--seconds="))?.split("=")[1]);
const durationSeconds=Math.max(10,Math.min(900,requestedSeconds||180));
const server=spawn(process.execPath,["dist/server/index.js"],{cwd:process.cwd(),env:{...process.env,PORT:String(port)},stdio:"pipe"});
server.stderr.on("data",(chunk)=>process.stderr.write(String(chunk)));
let socket:Socket|undefined;let snapshotCount=0;let firstSnapshot:FpsSnapshot|undefined;let lastSnapshot:FpsSnapshot|undefined;let firstReceived=0;let lastReceived=0;let elapsedTicks=0;let initialBotPositions=new Map<string,{x:number;z:number}>();let botIds=new Set<string>();let botsMoved=false;let botsShot=false;const botTracks=new Map<string,{at:number;x:number;z:number}[]>();let botTopSpeed=0;
const waitFor=async<T>(check:()=>T|false|Promise<T|false>,label:string,timeout=12_000):Promise<T>=>{const until=Date.now()+timeout;while(Date.now()<until){const value=await check();if(value)return value;await delay(50);}throw new Error(`Tempo esgotado: ${label}`);};
const processMemory=()=>{try{if(process.platform==="win32")return Number(execFileSync("powershell.exe",["-NoProfile","-Command",`(Get-Process -Id ${server.pid}).WorkingSet64`],{encoding:"utf8"}).trim());return Number(execFileSync("ps",["-o","rss=","-p",String(server.pid)],{encoding:"utf8"}).trim())*1024;}catch{return null;}};
try{
  await waitFor(async()=>{try{return (await(await fetch(`${origin}/api/health`)).json()).ok;}catch{return false;}},"servidor FPS");
  socket=io(`${origin}/fps`,{auth:{token:`fps-simulator-${port}`},transports:["websocket"]});
  await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Não conectou ao servidor FPS")),5000);socket!.once("connect",()=>{clearTimeout(timer);resolve();});});
  const state=(predicate:(view:FpsRoomView)=>boolean,label:string)=>new Promise<FpsRoomView>((resolve,reject)=>{const timer=setTimeout(()=>{socket!.off("state",handler);reject(new Error(`Tempo esgotado: ${label}`));},12_000);const handler=(view:FpsRoomView)=>{if(predicate(view)){clearTimeout(timer);socket!.off("state",handler);resolve(view);}};socket!.on("state",handler);});
  const created=state((view)=>view.phase==="lobby","criação da sala");
  socket.emit("create",{name:"Carga FPS",config:{maxPlayers:10,durationMinutes:3,killLimit:0,botCount:9,botDifficulty:"medio",mapId: simMap.id}});
  const lobby=await created;if(lobby.players.length!==1||lobby.config.botCount!==9)throw new Error("Configuração da sala de carga inválida");
  const started=state((view)=>view.phase==="countdown"&&view.players.length===10&&view.players.filter((player)=>player.isBot).length===9,"bots no início");
  socket.emit("start");const startedView=await started;botIds=new Set(startedView.players.filter((player)=>player.isBot).map((player)=>player.id));
  const playing=state((view)=>view.phase==="playing","início da partida");await playing;
  const startMemory=processMemory();let peakMemory=startMemory;
  socket.on("snapshot",(snapshot:FpsSnapshot)=>{
    const received=performance.now();snapshotCount++;firstReceived ||= received;
    if(lastSnapshot)elapsedTicks+=snapshot.tick-lastSnapshot.tick;
    firstSnapshot??=snapshot;lastSnapshot=snapshot;lastReceived=received;
    for(const player of snapshot.players){
      if(!Number.isFinite(player.x)||!Number.isFinite(player.y)||!Number.isFinite(player.z)||Math.abs(player.x)>bound||Math.abs(player.z)>bound||player.health<0||player.health>100)throw new Error(`Estado inválido do jogador ${player.id}`);
      // Velocidade dos bots: maior deslocamento líquido numa janela de ~1 s (no relógio do servidor).
      if(!botIds.has(player.id)||!player.alive){botTracks.delete(player.id);continue;}
      const track=botTracks.get(player.id)??[];botTracks.set(player.id,track);track.push({at:snapshot.at,x:player.x,z:player.z});
      while(track.length&&snapshot.at-track[0].at>1000)track.shift();
      if(track.length>1&&snapshot.at-track[0].at>=900){const first=track[0];const speed=Math.hypot(player.x-first.x,player.z-first.z)/((snapshot.at-first.at)/1000);if(speed<20)botTopSpeed=Math.max(botTopSpeed,speed);}
    }
    if(snapshot.roster)for(const entry of snapshot.roster)if(botIds.has(entry.id)&&entry.shots>0)botsShot=true;
  });
  const initial=await waitFor(()=>lastSnapshot??false,"primeiro snapshot",5000);
  initial.players.filter((player)=>botIds.has(player.id)).forEach((player)=>initialBotPositions.set(player.id,{x:player.x,z:player.z}));
  const startedAt=Date.now();let nextMemoryAt=startedAt+5000;
  while(Date.now()-startedAt<durationSeconds*1000){
    await delay(Math.min(1000,durationSeconds*1000-(Date.now()-startedAt)));
    const at=Date.now();if(at>=nextMemoryAt){const memory=processMemory();if(memory!==null)peakMemory=Math.max(peakMemory??memory,memory);nextMemoryAt=at+5000;}
    if(lastSnapshot)for(const player of lastSnapshot.players){const start=initialBotPositions.get(player.id);if(start&&Math.hypot(player.x-start.x,player.z-start.z)>.5)botsMoved=true;}
  }
  const endMemory=processMemory();
  const wallSeconds=Math.max(.001,(lastReceived-firstReceived)/1000);
  const tickRate=elapsedTicks/wallSeconds;
  const memoryGrowth=startMemory!==null&&endMemory!==null?Math.max(peakMemory??endMemory,endMemory)-startMemory:0;
  if(!lastSnapshot||lastSnapshot.players.length!==10)throw new Error("A sala não manteve os dez jogadores");
  if(!botsMoved)throw new Error("Os bots não se movimentaram durante a simulação");
  if(!botsShot)throw new Error("Os bots não efetuaram disparos durante a simulação");
  if(botTopSpeed<4)throw new Error(`Bots lentos demais: no máximo ${botTopSpeed.toFixed(2)} m/s em linha reta (esperado >= 4)`);
  const snapshotRate=snapshotCount/wallSeconds;
  if(snapshotRate<50||snapshotRate>70)throw new Error(`Taxa de snapshots fora de 60 Hz: ${snapshotRate.toFixed(1)} Hz`);
  if(tickRate<52||tickRate>68)throw new Error(`Frequência de simulação fora da faixa esperada: ${tickRate.toFixed(1)} Hz`);
  if(memoryGrowth>192*1024*1024)throw new Error(`Crescimento de memória do servidor acima do limite: ${Math.round(memoryGrowth/1024/1024)} MB`);
  console.log(`FPS servidor: 10 jogadores (9 bots), ${durationSeconds}s de rede real, ${snapshotCount} snapshots; ${botsMoved?"bots ativos":"bots parados"}${botsShot?", bots atiraram":""}; bots a até ${botTopSpeed.toFixed(2)} m/s em linha reta.`);
  console.log(`Tick medido: ${tickRate.toFixed(1)} Hz; snapshots: ${snapshotRate.toFixed(1)} Hz; memória do servidor: ${startMemory===null||endMemory===null?"indisponível":`${(startMemory/1024/1024).toFixed(1)}→${(endMemory/1024/1024).toFixed(1)} MB`}; estados inválidos: 0: OK`);
}finally{socket?.disconnect();server.kill();}
