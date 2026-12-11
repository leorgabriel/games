import { describe, expect, it } from "vitest";
import type { FpsPlayer } from "../shared/types.js";
import { combatAction, createFpsWorld, removeFpsActor } from "./fps-world.js";
import { buildFpsMatchResult, fpsTeamScore } from "./fps-match.js";

const players: FpsPlayer[] = ["A","B","C"].map((name,index)=>({id:`p${index}`,token:`t${index}`,name,ready:true,connected:true,color:"#fff",team:index%2?"tr" as const:"ct" as const}));

describe("resultado da partida FPS",()=>{
  it("ordena por abates, mortes e headshots",()=>{
    const world=createFpsWorld(players);
    Object.assign(world.actors.get("p0")!,{kills:4,deaths:2,headshots:3,shots:10,hits:6});
    Object.assign(world.actors.get("p1")!,{kills:4,deaths:1,headshots:1,shots:8,hits:4});
    Object.assign(world.actors.get("p2")!,{kills:4,deaths:1,headshots:2,shots:7,hits:6});
    world.teamScore = { ct: 8, tr: 4 };
    const result=buildFpsMatchResult(players,world);
    expect(result.leaderboard.map((entry)=>entry.playerId)).toEqual(["p2","p1","p0"]);
    expect(result.leaderboard[0].accuracy).toBe(86);
    // Mata-mata em equipe: CT (p0 + p2) somou 8 contra 4 do TR (p1).
    expect(result.teamScore).toEqual({ ct: 8, tr: 4 });
    expect(result.winningTeam).toBe("ct");
    expect(result.winners).toEqual(["p2","p0"]);
  });

  it("o placar do time persiste quando alguém sai, e quem saiu fica no placar final",()=>{
    const world=createFpsWorld(players);
    const shooter=world.actors.get("p1")!, victim=world.actors.get("p0")!;
    // TR (p1) mata p0 com um tiro na cabeça, à queima-roupa.
    shooter.body.x=0; shooter.body.z=0; victim.body.x=0; victim.body.z=-5; victim.history=[];
    const pitch=Math.atan2(1.7-1.6256,5);
    expect(combatAction(world,players,"p1",{type:"fire",seq:1,yaw:0,pitch},1000)).toBe(true);
    expect(world.teamScore).toEqual({ct:0,tr:1});
    removeFpsActor(world,players[1]);
    // Quem fez o ponto saiu: o ponto continua sendo do time.
    expect(fpsTeamScore(world)).toEqual({ct:0,tr:1});
    const remaining=players.filter((player)=>player.id!=="p1");
    const result=buildFpsMatchResult(remaining,world);
    expect(result.teamScore).toEqual({ct:0,tr:1});
    expect(result.winningTeam).toBe("tr");
    expect(result.leaderboard.find((entry)=>entry.playerId==="p1")).toMatchObject({name:"B",kills:1});
    expect(result.winners).toEqual(["p1"]);
  });

  it("empate de placar entre os times não tem vencedor",()=>{
    const world=createFpsWorld(players);
    Object.assign(world.actors.get("p0")!,{kills:3});
    Object.assign(world.actors.get("p1")!,{kills:5});
    Object.assign(world.actors.get("p2")!,{kills:2});
    world.teamScore = { ct: 5, tr: 5 };
    const result=buildFpsMatchResult(players,world);
    expect(result.winningTeam).toBeNull();
    expect(result.winners).toEqual([]);
  });

  it("cada time nasce no seu lado do mapa",()=>{
    const world=createFpsWorld(players);
    for(const actor of world.actors.values()){
      const expected = actor.team === "ct" ? 1 : -1;
      // Na Duna, CT fica a nordeste (x - z > 0) e TR a sudoeste.
      expect(Math.sign(actor.body.x - actor.body.z)).toBe(expected);
    }
  });
});
