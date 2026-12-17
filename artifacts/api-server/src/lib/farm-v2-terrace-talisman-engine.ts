type Charges=Readonly<{T01:number;T02:number;T03:number}>;

const int=(n:number,lo:number,hi:number)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;

/** Plan once inside the primary tap receipt transaction, after validating the legal tap.
 * Other talismans are evaluated only on the primary tap. The extra hit is a
 * derived damage-only action: never call the primary tap planner recursively.
 * Its actual allowed damage/target is resolved by the authoritative tap engine.
 */
export function planTerraceMarkTalismanTap<T extends Charges>(input:{
 charges:T; kind:"mark"|"assist"; marks:number; /** Server-owned uniform draw, 0 or 1. */ t02Draw?:number;
}) {
 const {charges,kind,marks,t02Draw}=input;
 if(!int(marks,0,5)||!int(charges.T01,0,3)||!int(charges.T02,0,3)||!int(charges.T03,0,1))
  throw new Error("INVALID_TERRACE_TALISMAN_STATE");
 if(kind==="assist") return {primaryMarks:marks,charges,extraHit:null};
 if(marks<1) throw new Error("INVALID_TERRACE_MARKS");
 if(charges.T02>0 && (t02Draw===undefined||!int(t02Draw,0,1))) throw new Error("TERRACE_T02_DRAW_REQUIRED");
 const consumeT03=charges.T03>0;
 const consumeT01=!consumeT03 && charges.T01>0;
 const primaryMarks=consumeT03 ? 5 : consumeT01 ? Math.max(marks,3) : marks;
 const next={...charges,T03:charges.T03-(consumeT03?1:0),T01:charges.T01-(consumeT01?1:0),
  T02:Math.max(0,charges.T02-1)};
 const extraHit=charges.T02>0 && t02Draw===0 ? {
  kind:"damage_only" as const,consumeOtherTalismanCharges:false,consumeTapQuota:false,
  awardMarks:false, triggerTalismanRolls:false,
 } : null;
 return {primaryMarks,charges:next,extraHit};
}

type Tile=Readonly<{slot:number;barrier:number}>;
/** Use locked obstacles of the current layer only. Independent server draws
 * supply an unordered uniform choice without replacement and damage per tile.
 * A zero-target plan refuses before drawing or consuming an item.
 */
export function planTerraceT06(input:{
 tiles:readonly Tile[]; inBuzhou:boolean; pickIndex:(exclusiveMax:number)=>number;
 drawDamage:()=>number;
}){
 if(input.inBuzhou) return {status:"closed" as const,targets:[],consume:false};
 const seen=new Set<number>();
 for(const tile of input.tiles){
  if(!int(tile.slot,0,119)||!int(tile.barrier,0,400)||seen.has(tile.slot))
   throw new Error("INVALID_TERRACE_T06_TILE");
  seen.add(tile.slot);
 }
 const candidates=input.tiles.filter(tile=>tile.barrier>0).sort((a,b)=>a.slot-b.slot);
 const targets=[];
 for(let i=0,n=Math.min(candidates.length,3);i<n;i++){
  const at=input.pickIndex(candidates.length);
  if(!int(at,0,candidates.length-1)) throw new Error("INVALID_TERRACE_T06_DRAW");
  const [tile]=candidates.splice(at,1);
  const rolled=input.drawDamage();
  if(!int(rolled,80,120)) throw new Error("INVALID_TERRACE_T06_DAMAGE");
  const effective=Math.min(tile.barrier,rolled);
  targets.push({slot:tile.slot,damage:effective,barrierLeft:tile.barrier-effective,cleared:tile.barrier===effective});
 }
 return {status:targets.length?"ok" as const:"no_obstacles" as const,targets,consume:targets.length>0};
}
