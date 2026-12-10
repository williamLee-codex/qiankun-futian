import { additiveFarmHarvestEnabled } from "./farm-v2-harvest-policy";
import { decodeFarmPetState } from "./farm-v2-json-codecs";
import { reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { deterministicFarmSpiritYieldPercent } from "../../../qiankun-farm/src/game/v2/petEffectsRuntime";

/** Release-gated with the rest of the revised spirit abilities, never client input. */
export function verifiedFarmSpiritYieldPercent(
 petState:unknown,effectivePaidCrystals:number,landId:number,now:number,
):0|10|15|undefined{
 if(process.env.FARM_V2_SPIRIT_YIELD_ENABLED!=="1" || !additiveFarmHarvestEnabled())return undefined;
 if(!petState || typeof petState!=="object" || !Array.isArray((petState as {owned?:unknown}).owned))return 0;
 const owned=reconcileMilestonePets({state:decodeFarmPetState(petState),effectivePaidCrystals,now});
 return deterministicFarmSpiritYieldPercent(owned,landId,now);
}
