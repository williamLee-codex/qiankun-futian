type Known=boolean|null;
type FieldFlags=[Known,Known,Known,Known,Known,Known];
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const invalid=()=>new Error("INVALID_FRIEND_REQUEST");
const unavailable=()=>new Error("FRIEND_AUTHORITY_UNAVAILABLE");
const forbidden=()=>new Error("FRIEND_NOT_ALLOWED");
const obj=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
const known=(x:unknown):Known=>typeof x==="boolean"?x:null;
const and=(a:Known,b:boolean):Known=>b?a:false;
function six(data:unknown): FieldFlags{
 const values=Array.isArray(data)&&data.length===6?data:[];
 return [known(values[0]),known(values[1]),known(values[2]),known(values[3]),known(values[4]),known(values[5])];
}
function validPage(ids:readonly string[]){
 return ids.length>0&&ids.length<=15&&new Set(ids).size===ids.length&&ids.every(id=>typeof id==="string"&&uuid.test(id));
}
export function parseRosterStatusIds(query:unknown):string[]{
 const q=obj(query);
 if(!q||Object.keys(q).length!==1||typeof q.ids!=="string"||q.ids.length>15*37)throw invalid();
 const ids=q.ids.split(",");
 if(!validPage(ids))throw invalid();
 return ids;
}
function roster(value:unknown){
 const x=obj(value);
 if(!x||!Array.isArray(x.friends)||x.friends.length>512||x.allowed===false)throw unavailable();
 const ids=new Set<string>();
 for(const raw of x.friends){
  const id=obj(raw)?.id;
  if(typeof id!=="string"||!uuid.test(id.toLowerCase())||ids.has(id.toLowerCase()))throw unavailable();
  ids.add(id.toLowerCase());
 }
 return ids;
}
type StatusDeps={
 readRoster:()=>Promise<unknown>;
 readPaid:(id:string)=>Promise<unknown>;
 farmRows:(verified:readonly string[])=>Promise<unknown[]>;
};
export type FriendReleasedRosterStatus={id:string;farmerActive:Known;unlockedFields:FieldFlags};
/** Only aggregate six boolean access switches. Never selects raw JSON, crops or amounts. */
export const FARM_FRIEND_ROSTER_STATUS_SQL=`
SELECT p.user_id AS id,
 array_agg(l.access_active ORDER BY s.i) AS fields,
 array_agg(CASE jsonb_typeof(p.farmer_state->'enabledByLand'->(s.i::text))
 WHEN 'boolean' THEN (p.farmer_state->'enabledByLand'->>(s.i::text))::boolean
 ELSE NULL END ORDER BY s.i) AS "farmerSwitches"
FROM public.farm_v2_player_state AS p
CROSS JOIN generate_series(1,6) AS s(i)
LEFT JOIN public.farm_v2_land AS l ON l.user_id=p.user_id AND l.land_id=s.i
WHERE p.user_id=ANY($1::text[])
GROUP BY p.user_id`;
export async function queryAuthorizedRosterStatus(input:{viewer:string;ids:readonly string[]},d:StatusDeps){
 if(!uuid.test(input.viewer)||!validPage(input.ids))throw invalid();
 const requested=[...input.ids];
 const check=async()=>{
  const access=roster(await d.readRoster());
  if(requested.some(id=>!access.has(id)||id===input.viewer))throw forbidden();
 };
 await check(); // No field or paid authority queries are made with a foreign identifier.
 const paid=new Map<string,number>();
 for(let i=0;i<requested.length;i+=5){
  await Promise.all(requested.slice(i,i+5).map(async id=>{
   const q=obj(await d.readPaid(id));
   if(q?.allowed===false)throw forbidden();
   if(q?.allowed!==true||typeof q.targetPaidCrystals!=="number"||
     !Number.isSafeInteger(q.targetPaidCrystals)||q.targetPaidCrystals<0)throw unavailable();
   paid.set(id,q.targetPaidCrystals);
  }));
 }
 const rows=await d.farmRows(requested);
 await check(); // Do not disclose any projected state after a live membership change.
 const projected=new Map<string,FriendReleasedRosterStatus>();
 if(!Array.isArray(rows)||rows.length>requested.length)throw unavailable();
 for(const out of rows){
  const r=obj(out);
  if(!r||typeof r.id!=="string"||!paid.has(r.id)||projected.has(r.id))throw unavailable();
  const qualification=paid.get(r.id)!;
  const x=six(r.fields), y=six(r.farmerSwitches);
  const actual=y.some(v=>v===true)?true:y.every(v=>v===false)?false:null;
  projected.set(r.id,{id:r.id,
   farmerActive:and(actual,qualification>=999),
   unlockedFields:[x[0],x[1],x[2],and(x[3],qualification>=100),and(x[4],qualification>=300),and(x[5],qualification>=600)]});
 }
 return {friends:requested.map(id=>projected.get(id)??{id,farmerActive:null,unlockedFields:six(null)})};
}
