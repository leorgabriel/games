import { patioMap } from "../shared/map.js";
import type { FpsBotDifficulty, FpsCombatAction, FpsInputPacket, FpsPlayer } from "../shared/types.js";
import { FPS_WEAPONS, type FpsWeaponId } from "../shared/weapons.js";
import { combatAction, queueFpsInput, type FpsWorld } from "./fps-world.js";

export type FpsBotBrain = { seq: number; combatSeq: number; thinkAt: number; fireAt: number; reactionAt: number; targetId?: string; waypoint: number };
const tuning = {
  facil: { reaction: 1050, spread: .085, fireDelay: 1.2 },
  medio: { reaction: 550, spread: .04, fireDelay: 1 },
  dificil: { reaction: 300, spread: .014, fireDelay: .85 },
} as const;

export function createFpsBotBrains(players: FpsPlayer[]): Map<string, FpsBotBrain> {
  return new Map(players.filter((player) => player.isBot).map((player, index) => [player.id, { seq: 0, combatSeq: 0, thinkAt: 0, fireAt: 0, reactionAt: 0, waypoint: index % patioMap.waypoints.length }]));
}

export function fpsHasLineOfSight(start: {x:number;y:number;z:number}, end: {x:number;y:number;z:number}): boolean {
  for (const box of patioMap.boxes) {
    const lo = [box.x - box.width/2, box.y, box.z - box.depth/2];
    const hi = [box.x + box.width/2, box.y + box.height, box.z + box.depth/2];
    const origin = [start.x,start.y,start.z], direction = [end.x-start.x,end.y-start.y,end.z-start.z];
    let near=0, far=1, blocked=false;
    for(let axis=0;axis<3;axis++) {
      const d=direction[axis], o=origin[axis];
      if(Math.abs(d)<1e-8){if(o<lo[axis]||o>hi[axis]){blocked=true;break;}continue;}
      let a=(lo[axis]-o)/d,b=(hi[axis]-o)/d;if(a>b)[a,b]=[b,a];near=Math.max(near,a);far=Math.min(far,b);
      if(near>far){blocked=true;break;}
    }
    if(!blocked&&near<.99&&far>0)return false;
  }
  return true;
}

export function advanceFpsBots(world: FpsWorld, players: FpsPlayer[], brains: Map<string,FpsBotBrain>, difficulty: FpsBotDifficulty, at=Date.now()): void {
  const skill=tuning[difficulty];
  for(const player of players) {
    if(!player.isBot)continue;
    const actor=world.actors.get(player.id), brain=brains.get(player.id);
    if(!actor||!brain||!actor.alive||at<brain.thinkAt)continue;
    brain.thinkAt=at+100;
    let target:FpsPlayer|undefined, targetActor:typeof actor|undefined, targetDistance=Infinity;
    for(const candidate of players) {
      if(candidate.id===player.id)continue;
      const other=world.actors.get(candidate.id);if(!other?.alive)continue;
      const distance=Math.hypot(other.body.x-actor.body.x,other.body.z-actor.body.z);
      if(distance>=targetDistance)continue;
      const start={x:actor.body.x,y:actor.body.y+(actor.body.crouched ? .96 : 1.58),z:actor.body.z};
      const end={x:other.body.x,y:other.body.y+1.35,z:other.body.z};
      if(fpsHasLineOfSight(start,end)){target=candidate;targetActor=other;targetDistance=distance;}
    }
    let destination=patioMap.waypoints[brain.waypoint];
    let yaw=actor.yaw, pitch=0, forward=0, right=0;
    if(target&&targetActor) {
      if(brain.targetId!==target.id){brain.targetId=target.id;brain.reactionAt=at+skill.reaction;}
      const dx=targetActor.body.x-actor.body.x,dz=targetActor.body.z-actor.body.z,dy=targetActor.body.y+1.35-(actor.body.y+1.58);
      const distance=Math.max(.01,Math.hypot(dx,dz));
      yaw=Math.atan2(-dx,-dz); pitch=Math.atan2(dy,distance);
      forward=targetDistance>9?1:0; right=targetDistance<9?(world.tick%2 ? .65 : -.65):0;
      if(at>=brain.reactionAt&&targetDistance<FPS_WEAPONS[actor.weapon].range*.82&&at>=brain.fireAt) {
        const aimNoise=Math.sin((world.tick+player.id.length*17)*.73)*skill.spread;
        const shot:FpsCombatAction={type:"fire",seq:++brain.combatSeq,yaw:yaw+aimNoise,pitch:pitch+aimNoise*.45,shotAt:at};
        if(actor.ammo[actor.weapon].magazine===0&&actor.ammo[actor.weapon].reserve>0) {
          combatAction(world,players,player.id,{type:"reload"},at);brain.fireAt=at+FPS_WEAPONS[actor.weapon].reloadMs;
        } else {
          if(actor.ammo[actor.weapon].magazine===0&&actor.weapon!=="pistol")combatAction(world,players,player.id,{type:"weapon",weapon:"pistol"},at);
          else {combatAction(world,players,player.id,shot,at);brain.fireAt=at+FPS_WEAPONS[actor.weapon].fireMs*skill.fireDelay;}
        }
      }
    } else {
      brain.targetId=undefined;
      if(Math.hypot(destination.x-actor.body.x,destination.z-actor.body.z)<2) {brain.waypoint=(brain.waypoint+1)%patioMap.waypoints.length;destination=patioMap.waypoints[brain.waypoint];}
      yaw=Math.atan2(-(destination.x-actor.body.x),-(destination.z-actor.body.z));forward=.75;
    }
    const input:FpsInputPacket={seq:++brain.seq,input:{forward,right,yaw,jump:false,crouch:!!target&&targetDistance>10,walk:difficulty==="dificil"&&targetDistance<7},pitch};
    queueFpsInput(actor,input,at);
  }
}
