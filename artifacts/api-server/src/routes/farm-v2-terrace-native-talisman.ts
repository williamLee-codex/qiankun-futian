export const NATIVE_TALISMAN_SQL="select farm_v2_terrace.commit_native_talisman_attempt_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::smallint,$7::text,$8::text,$9::smallint) as receipt";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Operation="talisman"|"damage";
type Command={actorId:string;requestId:string;teamId:string;week:string;layer:number;parameters:object};
type Deps={
 authorize:(input:{userId:string;requestId:string;action:string;launchToken:string},run:()=>Promise<unknown>)=>Promise<unknown>;
 authority:()=>{userId:string;operationId:string}|undefined;
 query:(text:string,args:[string,string,string,string,string,number,Operation,string,number|null])=>Promise<{rows:{receipt?:unknown}[]}>;
};
export function createNativeTalisman(operation:Operation,deps:Deps){
 const action=operation==="damage"?"POST:/farm/v2/terrace/grid/talisman/damage":"POST:/farm/v2/terrace/grid/talisman";
 return async(c:Command,launchToken:unknown)=>{
  if(typeof launchToken!=="string"||!launchToken||c.layer<1||c.layer>13||
   c.requestId.startsWith("auto-hunt:v1:")||c.requestId.startsWith("auto-event:v1:"))return {status:"unconfirmed"};
  const p=c.parameters as {id?:unknown;slot?:unknown};
  if(typeof p.id!=="string")return {status:"unconfirmed"};
  const id=p.id;
  if(c.layer===13&&(operation!=="talisman"||!["T01","T02","T03","T11","T12"].includes(id)))return {status:"unconfirmed"};
  let slot:number|null=null;
  if(operation==="damage"){
   if(id==="T04"&&typeof p.slot==="number"&&Number.isSafeInteger(p.slot)&&p.slot>=0)slot=p.slot;
   else if(id!=="T06"||p.slot!==null)return {status:"unconfirmed"};
  }else if(!["T01","T02","T03","T05","T07","T08","T09","T10","T11","T12"].includes(id)||p.slot!==undefined)return {status:"unconfirmed"};
  return deps.authorize({userId:c.actorId,requestId:c.requestId,launchToken,action},async()=>{
   const ctx=deps.authority();
   if(!ctx||ctx.userId!==c.actorId||!uuid.test(ctx.operationId))return {status:"unconfirmed"};
   const r=await deps.query(NATIVE_TALISMAN_SQL,[c.actorId,ctx.operationId,c.requestId,c.teamId,c.week,c.layer,operation,id,slot]);
   return r.rows.length===1&&r.rows[0]?.receipt&&typeof r.rows[0].receipt==="object"?r.rows[0].receipt:{status:"unconfirmed"};
  });
 };
}
