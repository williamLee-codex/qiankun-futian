export const AUTO_PURCHASE = "farm/v2/terrace/auto-hunt/purchase";
export const AUTO_TOGGLE = "farm/v2/terrace/team/auto";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export type AutoScope={teamId:string;week:string};
export type AutoToggle={scope:AutoScope;seatedAt:string;expectedRevision:number;enabled:boolean};
export type AutoState={scope:AutoScope;seatedAt:string;revision:number;owned:boolean;enabled:boolean;canEnable:boolean;purchaseAvailable:boolean};
export type AutoIntent={path:typeof AUTO_PURCHASE}|{path:typeof AUTO_TOGGLE;body:AutoToggle};
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))throw Error("INVALID_AUTO_RESPONSE");return v as Record<string,unknown>;}
function scope(v:unknown):AutoScope{
 const x=obj(v);
 if(typeof x.teamId!=="string"||!uuid.test(x.teamId)||typeof x.week!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x.week)||new Date(x.week+"T00:00:00Z").getUTCDay()!==1)throw Error("INVALID_AUTO_SCOPE");
 return {teamId:x.teamId,week:x.week};
}
function tenure(v:unknown):string {if(typeof v!=="string"||!Number.isFinite(Date.parse(v))||!/(Z|[+-]\d{2}:\d{2})$/.test(v))throw Error("INVALID_AUTO_TENURE");return v;}
function revision(v:unknown):number {if(typeof v!=="number"||!Number.isInteger(v)||v<0||v>2147483646)throw Error("INVALID_AUTO_REVISION");return v;}
function bool(v:unknown):boolean {if(typeof v!=="boolean")throw Error("INVALID_AUTO_STATE");return v;}
export function parseAutoState(v:unknown,expected:AutoScope):AutoState {
 const x=obj(v),s=scope(x.scope);
 if(x.status!=="ok"||s.teamId!==expected.teamId||s.week!==expected.week)throw Error("INVALID_AUTO_SCOPE");
 return {scope:s,seatedAt:tenure(x.seatedAt),revision:revision(x.revision),owned:bool(x.owned),enabled:bool(x.enabled),canEnable:bool(x.canEnable),purchaseAvailable:bool(x.purchaseAvailable)};
}
export function parseAutoToggle(v:unknown):AutoToggle {
 const x=obj(v);return {scope:scope(x.scope),seatedAt:tenure(x.seatedAt),expectedRevision:revision(x.expectedRevision),enabled:bool(x.enabled)};
}
export function parseAutoReceipt(v:unknown,path:string,id:string,intent?:AutoToggle):{status:string} {
 const x=obj(v);if(x.requestId!==id||typeof x.status!=="string")throw Error("INVALID_AUTO_RECEIPT");
 if(path===AUTO_PURCHASE){
  if(["purchased","already_owned"].includes(x.status)&&typeof x.transactionId==="string"&&uuid.test(x.transactionId)) return {status:x.status};
  if(["insufficient_funds","wallet_not_active"].includes(x.status))return {status:x.status};
 } else if(intent){
  if(x.status==="ok"&&x.enabled===intent.enabled&&x.revision===intent.expectedRevision+1)return {status:x.status};
  if(["revision_conflict","stale_scope","membership_required","not_entitled","intent_conflict"].includes(x.status))return {status:x.status};
 }
 throw Error("INVALID_AUTO_RECEIPT");
}
export type AutoHuntApi={
 status(scope:AutoScope):Promise<AutoState>;
 pending():Promise<AutoIntent|null>;
 purchase():Promise<{status:string}>;
 toggle(intent:AutoToggle):Promise<{status:string}>;
};
