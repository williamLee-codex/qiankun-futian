import {
  layerColumns, strikeableSlots, type LayerGeometry,
} from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Grid";
import { TERRACE_LAYERS } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";

const capacity = {soil:120,root:250,rock:400} as const;
type TapBasis = {
  layer: number;
  grid: LayerGeometry;
  slot: number | null;
  auto: boolean;
  // Counters and baseline roll are produced by the locked server authority.
  stampRemaining: number;
  assistRemaining: number;
  personalScoringStrikesToday: number;
  baseStrike: number;
  hasAnyOtherEffect: boolean;
};

type TapPlan = {status:"wrong_layer"|"unconfirmed"|"daily_limit"|"slot_not_strikeable"} | {
  status:"ok"; slot:number; kind:"mark"|"assist"; baseStrike:number; appliedDamage:number;
  barrierLeft:number; cleared:boolean; teamProgress:number; personalBreaks:number;
};
const validCount=(n:number,max:number)=>Number.isSafeInteger(n) && n>=0 && n<=max;

/**
 * Planning step for the native tap transaction. Only call on an already
 * authenticated, locked seat and the sealed canonical layer (never request
 * supplied stats, quota, terrain, or RNG). This helper alone is not a tap:
 * it never decrements a quota, draws the event or treasure, writes, or pays.
 */
export function planTerraceBaseTap(basis:TapBasis):TapPlan {
  const {layer,grid}=basis;
  const spec=TERRACE_LAYERS[layer-1];
  if(!spec || grid.layer!==layer) return {status:"wrong_layer"};
  if(basis.hasAnyOtherEffect || !validCount(basis.stampRemaining,3) || !validCount(basis.assistRemaining,3) ||
     !validCount(basis.personalScoringStrikesToday,3) || basis.baseStrike<30 || !validCount(basis.baseStrike,157) ||
     grid.slots.length!==spec.slots || grid.cols!==layerColumns(spec.slots) ||
     grid.rows!==Math.ceil(spec.slots/grid.cols) || grid.slots.some((cell,index)=>
       cell.slot!==index || cell.row!==Math.floor(index/grid.cols) || cell.col!==index%grid.cols ||
       !validCount(cell.barrier,capacity[cell.material]) || cell.cleared!==(cell.barrier===0)))
    return {status:"unconfirmed"};

  const kind=basis.stampRemaining>0 ? "mark" : basis.assistRemaining>0 ? "assist" : undefined;
  if(!kind) return {status:"daily_limit"};
  const legal = strikeableSlots(grid);
  const selection = basis.auto
    ? basis.slot===null ? legal.reduce<number|undefined>((best,id)=>
      best===undefined || grid.slots[id]!.barrier>grid.slots[best]!.barrier ? id : best,undefined) : undefined
    : basis.slot!==null && legal.includes(basis.slot) ? basis.slot : undefined;
  if(selection===undefined) return {status:"slot_not_strikeable"};

  const current=grid.slots[selection]!;
  const appliedDamage=Math.min(current.barrier,basis.baseStrike);
  const barrierLeft=current.barrier-appliedDamage;
  return {status:"ok",slot:selection,kind,baseStrike:basis.baseStrike,appliedDamage,barrierLeft,
    cleared:barrierLeft===0,teamProgress:appliedDamage,
    personalBreaks:kind==="mark" && basis.personalScoringStrikesToday<3 ? appliedDamage : 0};
}