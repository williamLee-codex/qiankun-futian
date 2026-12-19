/**
 * The private adapter supplies the actor's complete projected Core roster after security verification.
 * Browser-selected friends or caller-supplied counts must never be passed here.
 */
export type ReadOneClickCoreRoster = (input:{actorId:string;targetId:string})=>Promise<unknown>;
export type OneClickCoreRow = {id:string;farmerEligible:boolean};
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const refused=()=>new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
export function verifiedOneClickCoreRoster(value:unknown,actorId:string,targetId?:string):OneClickCoreRow[] {
  if (!value || typeof value!=="object") throw refused();
  const r=value as Record<string,unknown>;
  if(r.allowed!==true||r.ownerId!==actorId||!Array.isArray(r.friends)||r.friends.length>512)throw refused();
  const result:OneClickCoreRow[]=[],seen=new Set<string>();
  for(const f of r.friends) {
    if(!f || typeof f!=="object" || typeof f.id!=="string" || !UUID.test(f.id) || f.id===actorId ||
       seen.has(f.id) || typeof f.farmerEligible!=="boolean") throw refused();
    seen.add(f.id);result.push({id:f.id,farmerEligible:f.farmerEligible});
  }
  if(targetId&&!seen.has(targetId))throw new Error("MUTUAL_FRIEND_REQUIRED");
  return result;
}
export function oneClickDailyLimit(core: readonly OneClickCoreRow[], farm:ReadonlyMap<string,unknown>):number {
  let n=0;
  for(const friend of core) {
    if(!friend.farmerEligible){n++;continue;}
    const f=farm.get(friend.id) as {enabledByLand?: Record<string,unknown>}|undefined;
    const values=[1,2,3,4,5,6].map(x=>f?.enabledByLand?.[x]);
    if(values.some(x=>x===true))continue;
    if(!values.every(x=>x===false))throw refused();
    n++;
  }
  return n;
}
