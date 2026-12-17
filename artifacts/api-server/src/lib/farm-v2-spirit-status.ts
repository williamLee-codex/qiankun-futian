import { FARM_V2_PETS, createFarmPetState, reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { decodeFarmPetState } from "./farm-v2-json-codecs";
import { readCommittedSpiritRate } from "./farm-v2-harvest-input-0051";

type StatusInput={userId:string;petState:unknown;effectivePaidCrystals:number;now:number};
type Env=Readonly<Record<string,string|undefined>>;

export function readFarmV2SpiritStatus(input:StatusInput,env:Env=process.env) {
  const raw=input.petState as {owned?:unknown}|null;
  const state=reconcileMilestonePets({
    state:Array.isArray(raw?.owned) ? decodeFarmPetState(raw) : createFarmPetState(),
    effectivePaidCrystals:Number.isSafeInteger(input.effectivePaidCrystals)&&input.effectivePaidCrystals>=0 ? input.effectivePaidCrystals : 0,
    now:input.now,
  });
  const owned=FARM_V2_PETS.map(({id})=>id).filter(id=>state.owned.has(id));
  const {activePetId,activeUntil}=state;
  const active=activePetId!==null && owned.includes(activePetId) && typeof activeUntil==="number" &&
    Number.isSafeInteger(activeUntil) && activeUntil>input.now ? {id:activePetId,untilMs:activeUntil} : null;
  return {active,owned,borrowProtectionPercent:active?.id==="\u8f9f\u90aa\u72fb\u730a" ? 30 : 0,
    fixedYieldEnabled:false,fields:[],...(env.FARM_V2_VERIFIED_SPIRIT_CHANCES==="1" ? {revisedChanceEnabled:true} : {})};
}

export async function readCommittedFarmV2SpiritStatus(reader:Parameters<typeof readCommittedSpiritRate>[0],input:StatusInput,env:Env=process.env) {
  const current=readFarmV2SpiritStatus(input,env);
  if(env.FARM_V2_FARMER_SPIRIT_HISTORY!=="1") return current;
  const expected=current.active?.id==="\u5c0b\u661f\u72ac" ? 10 : current.active?.id==="\u4e7e\u5764\u9e92\u9e9f" ? 15 : 0;
  return {...current,fixedYieldEnabled:await readCommittedSpiritRate(reader,input)===expected};
}
