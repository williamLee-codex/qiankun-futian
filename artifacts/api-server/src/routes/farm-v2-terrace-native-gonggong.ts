export const GONGGONG_ACTION="POST:/farm/v2/terrace/grid/gonggong";
export const GONGGONG_SQL="select farm_v2_terrace.commit_gonggong_attempt_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date) as receipt";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Command={actorId:string;requestId:string;teamId:string;week:string;layer:number;parameters:object};
type Deps={
 authorize:(input:{userId:string;requestId:string;action:string;launchToken:string},run:()=>Promise<unknown>)=>Promise<unknown>;
 authority:()=>{userId:string;operationId:string}|undefined;
 query:(text:string,args:[string,string,string,string,string])=>Promise<{rows:{receipt?:unknown}[]}>;
};
export function createNativeGonggong(deps:Deps){
 return async(c:Command,launchToken:unknown)=>{
  if(typeof launchToken!=="string"||!launchToken||c.layer!==13||Object.keys(c.parameters).length||
   !/^[A-Za-z0-9._:-]{1,120}$/.test(c.requestId)||c.requestId.startsWith("auto-hunt:v1:"))return {status:"unconfirmed"};
  return deps.authorize({userId:c.actorId,requestId:c.requestId,launchToken,action:GONGGONG_ACTION},async()=>{
   const ctx=deps.authority();
   if(!ctx||ctx.userId!==c.actorId||!uuid.test(ctx.operationId))return {status:"unconfirmed"};
   const r=await deps.query(GONGGONG_SQL,[c.actorId,ctx.operationId,c.requestId,c.teamId,c.week]);
   const receipt=r.rows.length===1?r.rows[0]?.receipt:undefined;
   if(!receipt||typeof receipt!=="object")return {status:"unconfirmed"};
   const x=receipt as {status?:unknown;damage?:unknown;marks?:unknown};
   if(x.status==="ok"&&(Object.keys(x).sort().join(',')!=="damage,marks,status"||typeof x.damage!=="number"||!Number.isSafeInteger(x.damage)||x.damage<30||x.damage>314||typeof x.marks!=="number"||!Number.isSafeInteger(x.marks)||x.marks<1||x.marks>5))return {status:"unconfirmed"};
   return receipt;
  });
 };
}
