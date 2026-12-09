import { describe, expect, it } from "vitest";
import type { FpsPlayer } from "../shared/types.js";
import { createFpsWorld } from "./fps-world.js";
import { buildFpsMatchResult } from "./fps-match.js";

const players: FpsPlayer[] = ["A","B","C"].map((name,index)=>({id:`p${index}`,token:`t${index}`,name,ready:true,connected:true,color:"#fff"}));

describe("resultado da partida FPS",()=>{
  it("ordena por abates, mortes e headshots",()=>{
    const world=createFpsWorld(players);
    Object.assign(world.actors.get("p0")!,{kills:4,deaths:2,headshots:3,shots:10,hits:6});
    Object.assign(world.actors.get("p1")!,{kills:4,deaths:1,headshots:1,shots:8,hits:4});
    Object.assign(world.actors.get("p2")!,{kills:4,deaths:1,headshots:2,shots:7,hits:6});
    const result=buildFpsMatchResult(players,world);
    expect(result.leaderboard.map((entry)=>entry.playerId)).toEqual(["p2","p1","p0"]);
    expect(result.leaderboard[0].accuracy).toBe(86);
    expect(result.winners).toEqual(["p2"]);
  });

  it("declara todos empatados quando os três critérios empatam",()=>{
    const world=createFpsWorld(players);
    for(const actor of world.actors.values())Object.assign(actor,{kills:2,deaths:1,headshots:1});
    expect(buildFpsMatchResult(players,world).winners).toEqual(["p0","p1","p2"]);
  });
});
