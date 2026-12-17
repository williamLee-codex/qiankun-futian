import {
  GONGGONG_RULES, TERRACE_LAYERS, TIAN_POWER, gonggongOpen, rollTianPower,
} from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import { planTerraceMarkTalismanTap } from "./farm-v2-terrace-talisman-engine";

type Charges = Readonly<{T01:number;T02:number;T03:number}>;
type LockedGonggong = Readonly<{
  /** Scope selected by the same request/team/actor lock protocol as terrace taps. */
  layer: number;
  /** Complete native counts and remaining HP (never HUD, fixture or caller data). */
  terraces: readonly Readonly<{layer:number; tileCount:number; remaining:number}>[];
  /** Canonical locked mountain row required; never synthesize its initial HP. */
  mountain: Readonly<{barrier:number}> | null;
  /** Remaining seat/day mark quota, not quota including assistance. */
  stampRemaining: number;
  /** Native score receipt reservation: same actor/team/week; daily and weekly limits enforced there. */
  personalScore: "reserved"|"limit_reached";
  /** Same server-only base sample as regular tap; no client power nor effect-inclusive damage. */
  baseStrike: number;
  naturalMarks: number;
  charges: Charges;
  t02Draw?: number;
  /** Must be verified from native state; no default when effects are unknown. */
  hasUnsupportedDamageEffects: boolean;
}>;

const int=(n:unknown,min:number,max:number)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=min&&n<=max;
const maxBase=rollTianPower(TIAN_POWER.cap,1);
const unavailable={status:"unconfirmed"} as const;

/**
 * Unmounted transaction planner. Invoke only for a NEW native receipt, after
 * request/team/actor/seat/terrain locks and private personal score reservation.
 * For non-ok the parent must rollback reservations and write no state.
 * OK is a proposed atomic delta, NOT an issued receipt: settle quota, charges,
 * canonical mountain, mark/score writes, independent natural treasure and the
 * receipt together. Replays return the prior receipt without planning again.
 */
export function planLockedGonggongTap(state:LockedGonggong) {
  if(state.layer!==13 || !Array.isArray(state.terraces) ||
     state.terraces.length!==TERRACE_LAYERS.length ||
     !TERRACE_LAYERS.every((spec,i)=>{
       const l=state.terraces[i];
       return l?.layer===i+1 && l.tileCount===spec.slots && int(l.remaining,0,l.tileCount*400);
     }))
    return unavailable;
  if(!gonggongOpen(state.terraces.filter(l=>l.remaining===0).length)) return {status:"closed"} as const;
  if(!state.mountain || !int(state.mountain.barrier,0,Number.MAX_SAFE_INTEGER) || !int(state.stampRemaining,0,3))
    return unavailable;
  if(state.mountain.barrier===0) return {status:"closed"} as const;
  if(state.stampRemaining===0) return {status:"daily_limit"} as const;
  if((state.personalScore!=="reserved" && state.personalScore!=="limit_reached") ||
     !int(state.baseStrike,TIAN_POWER.base,maxBase) || state.hasUnsupportedDamageEffects!==false ||
     !int(state.naturalMarks,GONGGONG_RULES.marksPerStrike.min,GONGGONG_RULES.marksPerStrike.max) ||
     !state.charges || !int(state.charges.T01,0,3) || !int(state.charges.T02,0,3) ||
     !int(state.charges.T03,0,1) || (state.charges.T02>0 && !int(state.t02Draw,0,1))) return unavailable;
  const effects=planTerraceMarkTalismanTap({
    kind:"mark",marks:state.naturalMarks,charges:state.charges,t02Draw:state.t02Draw,
  });
  // Never consume T02 or publish a partial hit when the server cannot commit
  // its derived extra damage in the same native transaction.
  if(effects.extraHit) return unavailable;
  const damage=Math.min(state.baseStrike,state.mountain.barrier);
  return {
    status:"ok" as const,
    delta:{
      stampDebit:1,assistDebit:0,harmony:0,baseFruit:0,
      personalBreaks:state.personalScore==="reserved"?damage:0,
      marks:effects.primaryMarks,charges:effects.charges,
    },
    receipt:{status:"ok" as const, damage,marks:effects.primaryMarks,barrier_left:state.mountain.barrier-damage},
  };
}
