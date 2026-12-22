export const MANUAL_TAP_ACTION="POST:/farm/v2/terrace/grid/tap";
export const MANUAL_TAP_SQL="select farm_v2_terrace.commit_primary_manual_attempt_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::smallint,$7::smallint) as receipt";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Command={actorId:string;requestId:string;teamId:string;week:string;layer:number;parameters:object};
type Deps={
 authorize:(input:{userId:string;requestId:string;action:string;launchToken:string},run:()=>Promise<unknown>)=>Promise<unknown>;
 authority:()=>{userId:string;operationId:string}|undefined;
 query:(text:string,args:[string,string,string,string,string,number,number])=>Promise<{rows:{receipt?:unknown}[]}>;
};
export function createManualTerraceTap(deps:Deps){
 return async (c:Command,launchToken:unknown)=>{
  const p=c.parameters as {auto?:unknown;slot?:unknown};
  if(typeof launchToken!=="string"||!launchToken||c.requestId.startsWith("auto-hunt:v1:")||
    p.auto!==false||typeof p.slot!=="number"||!Number.isSafeInteger(p.slot)||p.slot<0) return {status:"unconfirmed"};
  const slot=p.slot;
  return deps.authorize({userId:c.actorId,requestId:c.requestId,launchToken,action:MANUAL_TAP_ACTION},async()=>{
   const ctx=deps.authority();
   if(!ctx||ctx.userId!==c.actorId||!uuid.test(ctx.operationId))return {status:"unconfirmed"};
   const result=await deps.query(MANUAL_TAP_SQL,[c.actorId,ctx.operationId,c.requestId,c.teamId,c.week,c.layer,slot]);
   const r=result.rows.length===1?result.rows[0]?.receipt:undefined;
   if(!r||typeof r!=="object")return {status:"unconfirmed"};
   const receipt=r as {status?:unknown;event?:unknown};
   if(receipt.status==="ok"&&receipt.event!==null)return {status:"unconfirmed"};
   return receipt;
  });
 };
}
