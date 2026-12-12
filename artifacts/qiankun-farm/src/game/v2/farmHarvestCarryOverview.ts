type Bonus=Readonly<{growth:number;harvest:number}>;
type Field=Readonly<{id:number;carry:number;nextMs?:number;exactPlants?:number;planter?:Bonus;nonNewbie?:Bonus;spirit?:number}>;
export type FarmHarvestCarryOverview=Readonly<{active:boolean;fields:readonly Field[]}>;
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const count=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
const pct=(x:unknown):x is Bonus=>obj(x)&&count(x.growth)&&count(x.harvest);
export function readFarmHarvestCarryOverview(value:unknown):FarmHarvestCarryOverview|null{
  if(!obj(value)||typeof value.active!=="boolean"||!Array.isArray(value.fields)||value.fields.length!==6)return null;
  const fields:Field[]=[],ids=new Set<number>();
  for(const c of value.fields){
    if(!obj(c)||!count(c.id)||c.id<1||c.id>6||ids.has(c.id)||!count(c.carry)||c.carry>99)return null;
    ids.add(c.id);const {id,carry}=c;
    if(!value.active){fields.push({id,carry});continue;}
    if(!count(c.nextMs)||!c.nextMs||!count(c.exactPlants)||!pct(c.planter)||!pct(c.nonNewbie)||!count(c.spirit)||
      ![0,10,15].includes(c.spirit)||(id===6&&c.spirit!==0))return null;
    fields.push({id,carry,nextMs:c.nextMs,exactPlants:c.exactPlants,planter:c.planter,nonNewbie:c.nonNewbie,spirit:c.spirit});
  }
  return {active:value.active,fields};
}
