import { expect, it } from "vitest";
import { planTerraceBaseTap } from "./farm-v2-terrace-tap-plan";
import { buildLayer } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Grid";

function snapshot() {
  const sealed=buildLayer(1,Object.fromEntries(Array.from({length:16},(_,i)=>[i,100])));
  return {...sealed, slots: sealed.slots.map(s=>s.slot===0 ? {...s,barrier:0,cleared:true}
    : s.slot===8 ? {...s,material:"rock" as const,barrier:400} : s.slot===7 ? {...s,material:"root" as const,barrier:200} : s)};
}
const basis={layer:1,hasAnyOtherEffect:false,baseStrike:136,stampRemaining:3,assistRemaining:2,personalScoringStrikesToday:0};

it("only selects faced-adjacent terrain and picks the largest legal barrier for auto",()=>{
  const grid=snapshot();
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:8}).status).toBe("slot_not_strikeable");
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:7})).toMatchObject({status:"ok",slot:7,appliedDamage:136,barrierLeft:64});
  expect(planTerraceBaseTap({...basis,grid,auto:true,slot:null})).toMatchObject({status:"ok",slot:7,appliedDamage:136});
});

it("splits valid team progress from capped personal score and never moves overflow",()=>{
  const grid=snapshot();
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:1})).toMatchObject({
    status:"ok",slot:1,kind:"mark",baseStrike:136,appliedDamage:100,barrierLeft:0,teamProgress:100,personalBreaks:100,
  });
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:1,stampRemaining:0})).toMatchObject({
    status:"ok",kind:"assist",teamProgress:100,personalBreaks:0,
  });
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:1,personalScoringStrikesToday:3})).toMatchObject({
    status:"ok",kind:"mark",teamProgress:100,personalBreaks:0,
  });
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:1,stampRemaining:0,assistRemaining:0}).status).toBe("daily_limit");
});

it("refuses incomplete layouts, different layers, and unhandled effects without mutating",()=>{
  const grid=snapshot();
  expect(planTerraceBaseTap({...basis,grid:{...grid,slots:grid.slots.slice(0,-1)},auto:false,slot:1}).status).toBe("unconfirmed");
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:1,layer:2}).status).toBe("wrong_layer");
  expect(planTerraceBaseTap({...basis,grid,auto:false,slot:1,hasAnyOtherEffect:true}).status).toBe("unconfirmed");
  expect(grid.slots[1]?.barrier).toBe(100);
});