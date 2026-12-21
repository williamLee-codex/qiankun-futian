import type { FarmLandId } from "./canonicalLandData";
import { formationBonuses } from "./formationEffects";
import { potAbilityForGrade } from "./potAbilityMatrix";
import { POT_GRADES } from "./potRuntime";
import { isNewbieHarvestWindow } from "./timeRuntime";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";

type Contribution = Readonly<{growth:number;harvest:number}>;
const categories = ["formation","planter","spiritBeast","friends","activity"] as const;
type FieldSources = Partial<Record<(typeof categories)[number],Contribution>>;
const natural = (n:number) => {
  if(!Number.isSafeInteger(n)||n<0)throw new RangeError("FARM_FIELD_BONUS_UNSAFE_VALUE");
  return n;
};
const percent = (ratio:{numerator:number;denominator:number}) =>
  natural(natural((ratio.numerator-ratio.denominator)*100)/ratio.denominator);

// Reconstructed against the 0051 artifact. These are integer sources; the
// separate Linlang half-point extension must not reinterpret legacy carry.
export function readFieldBonusSources(warehouse:WorkshopWarehouse,landId:FarmLandId,now:number,
  formation=formationBonuses(warehouse,now)) {
  const {pots}=workshopState(warehouse);
  let growth=0,harvest=0;
  const relevant:readonly FarmLandId[]=landId<=3?[1,4]:[2,5];
  for(const species of relevant){
    const matching=Array.isArray(pots)?pots.filter(p=>p?.species===species&&p.displayed===true):[];
    if(matching.length!==1)continue;
    const pot=matching[0];
    if(typeof pot.id!=="string"||!pot.id.trim()||!POT_GRADES.includes(pot.grade))continue;
    const benefit=potAbilityForGrade(species,pot.grade);
    if(benefit.kind==="growth")growth=benefit.percent;
    if(benefit.kind==="yield")harvest=benefit.percent;
  }
  return {formation:{growth:percent(formation.growthSpeed),harvest:percent(formation.harvestYield)},planter:{growth,harvest}};
}
export function totalFieldBonusPercent(sources:FieldSources):Contribution {
  let growth=0,harvest=0;
  for(const name of categories){
    const value=Object.hasOwn(sources,name)?sources[name]:undefined;
    if(value===undefined)continue;
    growth=natural(growth+natural(value.growth));
    harvest=natural(harvest+natural(value.harvest));
  }
  return {growth,harvest};
}
export function calculateUnroundedFieldBonus(baseMs:number,baseHarvest:number,sources:FieldSources,
  timing?:{firstFarmEnteredAt:number;harvestedAt:number}){
  if(natural(baseMs)===0)throw new RangeError("FARM_FIELD_BONUS_INVALID_DURATION");
  const total=totalFieldBonusPercent(sources);
  const newbie=timing&&isNewbieHarvestWindow(timing.firstFarmEnteredAt,timing.harvestedAt)?500:0;
  return {growthMs:{numerator:natural(baseMs*100),denominator:natural(100+total.growth)},
    cropUnits:{numerator:natural(natural(baseHarvest)*natural(100+total.harvest+newbie)),denominator:100}};
}
