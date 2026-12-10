import { describe, expect, it } from "vitest";
import type { FpsPlayer } from "../shared/types.js";
import { createFpsWorld } from "./fps-world.js";
import { buildFpsMatchResult } from "./fps-match.js";

const players: FpsPlayer[] = ["A","B","C"].map((name,index)=>({id:`p${index}`,token:`t${index}`,name,ready:true,connected:true,color:"#fff",team:index%2?"tr" as const:"ct" as const}));

describe("resultado da partida FPS",()=>{
  it("ordena por abates, mortes e headshots",()=>{
    const world=createFpsWorld(players);
    Object.assign(world.actors.get("p0")!,{kills:4,deaths:2,headshots:3,shots:10,hits:6});
    Object.assign(world.actors.get("p1")!,{kills:4,deaths:1,headshots:1,shots:8,hits:4});
    Object.assign(world.actors.get("p2")!,{kills:4,deaths:1,headshots:2,shots:7,hits:6});
    const result=buildFpsMatchResult(players,world);
    expect(result.leaderboard.map((entry)=>entry.playerId)).toEqual(["p2","p1","p0"]);
    expect(result.leaderboard[0].accuracy).toBe(86);
    // Mata-mata em equipe: CT (p0 + p2) somou 8 contra 4 do TR (p1).
    expect(result.teamScore).toEqual({ ct: 8, tr: 4 });
    expect(result.winningTeam).toBe("ct");
    expect(result.winners).toEqual(["p2","p0"]);
  });

  it("empate de placar entre os times não tem vencedor",()=>{
    const world=createFpsWorld(players);
    Object.assign(world.actors.get("p0")!,{kills:3});
    Object.assign(world.actors.get("p1")!,{kills:5});
    Object.assign(world.actors.get("p2")!,{kills:2});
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
