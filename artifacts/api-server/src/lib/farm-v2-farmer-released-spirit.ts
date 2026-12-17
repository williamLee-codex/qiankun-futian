import {randomInt} from "node:crypto";
import {sql,type SQL} from "drizzle-orm";
import {createFarmerSpiritEffects} from "../../../qiankun-farm/src/game/v2/farmerSpiritSchedule";
import {createFarmPetState,reconcileMilestonePets} from "../../../qiankun-farm/src/game/v2/petRuntime";
import type {FarmLandId} from "../../../qiankun-farm/src/game/v2/canonicalLandData";
import {decodeFarmPetState} from "./farm-v2-json-codecs";

type Reader={execute(query:SQL):Promise<{rows:Record<string,unknown>[]} >};
type Candidate={landId:FarmLandId; maturesAt:number|null; plantedAt:number|null};
type Options={userId:string;now:number;petState:unknown;effectivePaidCrystals:number;candidates:readonly Candidate[]};

async function readFarmerSpiritEffectsAt(reader:Reader,userId:string,start:number,now:number) {
  if(process.env.FARM_V2_FARMER_SPIRIT_HISTORY!=="1" || !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(now) || start<=0 || start>now) return undefined;
  const capability=await reader.execute(sql`SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='farm_v2_rewards' AND p.proname='read_farmer_spirit_history'
    AND pg_catalog.oidvectortypes(p.proargtypes)='text, bigint, bigint'
    AND pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE')
    AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')) AS available`);
  if(capability.rows[0]?.available!==true) return undefined;
  const verified=await reader.execute(sql`select farm_v2_rewards.read_farmer_spirit_history(
    ${userId},${start}::bigint,${now}::bigint) as timeline`);
  return createFarmerSpiritEffects(verified.rows[0]?.timeline);
}

function currentDog(input:Pick<Options,"petState"|"effectivePaidCrystals"|"now">) {
  const raw=input.petState as {owned?:unknown}|null;
  const state=reconcileMilestonePets({
    state:Array.isArray(raw?.owned) ? decodeFarmPetState(raw) : createFarmPetState(),
    effectivePaidCrystals:Number.isSafeInteger(input.effectivePaidCrystals) && input.effectivePaidCrystals>=0 ? input.effectivePaidCrystals : 0,
    now:input.now,
  });
  return state.activePetId==="尋星犬" && state.owned.has("尋星犬") &&
    Number.isSafeInteger(state.activeUntil) && state.activeUntil!>input.now;
}

function readReleasedDogSowCutoff() {
  const rawCutoff=process.env.FARM_V2_DOG_SEED_BATCH_FROM_MS;
  const parsed=rawCutoff && /^[1-9][0-9]{12,15}$/.test(rawCutoff) ? Number(rawCutoff) : NaN;
  return Number.isSafeInteger(parsed) && parsed<=864e13 ? parsed : undefined;
}

export function releasedCurrentSowWaiver(input:Pick<Options,"petState"|"effectivePaidCrystals"|"now">,draw=()=>randomInt(10)) {
  const cutoff=readReleasedDogSowCutoff();
  if(cutoff===undefined || input.now<cutoff || !currentDog(input)) return undefined;
  return (_land:FarmLandId,at:number)=>Number.isSafeInteger(at) && at===input.now && draw()===0;
}

export async function releasedFarmerSpiritOptions(reader:Reader,input:Options,draw=()=>randomInt(10)) {
  const {now,candidates}=input;
  const cutoff=readReleasedDogSowCutoff();
  const eligible=cutoff!==undefined && now>=cutoff && candidates.length>0;
  const earliestDue=candidates.reduce<number|undefined>((old,land)=>{
    const maturity=land.maturesAt;
    return land.landId<=5 && land.plantedAt!==null && maturity!==null && maturity<=now
      ? Math.min(old??maturity,maturity) : old;
  },undefined);
  const earliestPlant=eligible ? candidates.reduce((old,land)=>Math.min(old,land.maturesAt??now),now) : now;
  const earliestEffect=earliestDue===undefined
    ? eligible && earliestPlant<now ? Math.max(cutoff,earliestPlant) : undefined
    : Math.min(earliestDue,eligible ? Math.max(cutoff,earliestPlant) : now);
  const history=earliestEffect===undefined ? undefined : await readFarmerSpiritEffectsAt(reader,input.userId,earliestEffect,now);
  const dogNow=eligible && currentDog(input);
  return {
    fixedSpiritYieldAt:history?.fixedYieldAt,
    waiveSeedDebit:eligible ? (_land:FarmLandId,at:number)=>
      Number.isSafeInteger(at) && at>=cutoff &&
      (at===now ? dogNow : at<now && history?.dogSeedEligibleAt(at)===true) && draw()===0 : undefined,
  };
}
