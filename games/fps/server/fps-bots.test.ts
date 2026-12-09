import { describe, expect, it } from "vitest";
import type { FpsPlayer } from "../shared/types.js";
import { createFpsWorld } from "./fps-world.js";
import { advanceFpsBots, createFpsBotBrains, fpsHasLineOfSight } from "./fps-bots.js";

const players:FpsPlayer[]=[
  {id:"human",token:"h",name:"Humano",ready:true,connected:true,color:"#fff"},
  {id:"bot",token:"b",name:"Bot 1",ready:true,connected:true,color:"#aaa",isBot:true},
];

describe("IA básica de bots FPS",()=>{
  it("segue waypoints quando não encontra alvo visível",()=>{
    expect(fpsHasLineOfSight({x:-28,y:1,z:-28},{x:-25,y:1,z:-28})).toBe(true);
    expect(fpsHasLineOfSight({x:-5,y:1,z:-5},{x:5,y:1,z:5})).toBe(false);
    const world=createFpsWorld(players);world.actors.get("bot")!.body.x=-5;world.actors.get("bot")!.body.z=-5;world.actors.get("human")!.body.x=5;world.actors.get("human")!.body.z=5;const brains=createFpsBotBrains(players);
    advanceFpsBots(world,players,brains,"medio",1000);
    expect(world.actors.get("bot")!.queue).toHaveLength(1);
    expect(world.actors.get("bot")!.queue[0].input.forward).toBeGreaterThan(0);
  });

  it("espera o tempo de reação antes de disparar contra um alvo visível",()=>{
    const world=createFpsWorld(players);const bot=world.actors.get("bot")!,human=world.actors.get("human")!;
    bot.body.x=-28;bot.body.z=-28;human.body.x=-22;human.body.z=-28;
    const brains=createFpsBotBrains(players);
    advanceFpsBots(world,players,brains,"medio",1000);
    expect(bot.shots).toBe(0);
    advanceFpsBots(world,players,brains,"medio",1700);
    expect(bot.shots).toBe(1);
    expect(human.health).toBeLessThan(100);
  });
});
