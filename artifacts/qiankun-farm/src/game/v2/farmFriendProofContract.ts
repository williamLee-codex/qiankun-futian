import type {FarmFriendsRosterData} from "./friendsRosterModel";
export type FriendActionKind="BORROW"|"ASSIST";
export type FriendOneClickResult={successful:boolean;kind:FriendActionKind;landIds:number[]};
export type FriendOneClickProofTransport={
 read:()=>Promise<unknown>;act:(id:string,kind:FriendActionKind)=>Promise<FriendOneClickResult>;
 pending:()=>{id:string;kind:FriendActionKind}[];
 batch?:{act:(kind:FriendActionKind)=>Promise<FriendBatchReceipt>;pending:(kind:FriendActionKind)=>boolean};
};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const object=(v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const kind=(v:unknown):v is FriendActionKind=>v==="BORROW"||v==="ASSIST";
export const friendBatchRequired = {ASSIST:30,BORROW:50} as const;
export type FriendBatchUnlock={effectiveFriendCount:number;required:typeof friendBatchRequired};
export type FriendBatchReceipt={status:"complete"|"pending"|"expired";successful:number;skipped:number;failed:number;pending:number;blocked?:"FRIEND_BATCH_LOCKED"};
export function readFriendBatchUnlock(value:unknown,rosterSize:number):FriendBatchUnlock|null{
 const v=object(object(value)?.batchUnlock),required=object(v?.required);
 if(!v||!count(v.effectiveFriendCount)||v.effectiveFriendCount>512||v.effectiveFriendCount!==rosterSize||
    required?.ASSIST!==30||required?.BORROW!==50)return null;
 return {effectiveFriendCount:v.effectiveFriendCount,required:friendBatchRequired};
}
export function assertFriendBatchReceipt(value:unknown):FriendBatchReceipt{
 const v=object(value);
 if(!v||!(v.status==="complete"||v.status==="pending"||v.status==="expired")||
    !count(v.successful)||!count(v.skipped)||!count(v.failed)||!count(v.pending)||
    v.successful+v.skipped+v.failed+v.pending>512||
    (v.status==="complete"&&v.pending!==0)||
    (v.blocked!==undefined&&(v.blocked!=="FRIEND_BATCH_LOCKED"||v.status!=="pending")))
   throw new Error("FRIEND_BATCH_RECEIPT_UNCONFIRMED");
 return {status:v.status,successful:v.successful,skipped:v.skipped,failed:v.failed,pending:v.pending,
   ...v.blocked==="FRIEND_BATCH_LOCKED"&&{blocked:v.blocked}};
}

export function farmOneClickBrowserProofAllowed(build:unknown,origin:string|undefined,api:URL){
 return build==="1"&&api.protocol==="http:"&&api.hostname==="127.0.0.1"&&!!api.port&&origin===api.origin&&
   (api.pathname==="/api/"||api.pathname==="/api/farm-backend/")&&!api.username&&!api.password&&!api.search&&!api.hash;
}
export function assertFriendOneClickReceipt(value:unknown,expected:unknown):FriendOneClickResult {
 const v=object(value);
 if(!kind(expected)||!v||v.kind!==expected||typeof v.successful!=="boolean"||!Array.isArray(v.landIds)||
    v.landIds.length>(expected==="BORROW"?2:5)||new Set(v.landIds).size!==v.landIds.length||
    v.landIds.some(id=>!count(id)||id<(expected==="BORROW"?2:1)||id>5)||v.successful!==(v.landIds.length>0))
   throw new Error("FRIEND_ONE_CLICK_RECEIPT_UNCONFIRMED");
 return {kind:expected,successful:v.successful,landIds:v.landIds};
}
const messages:Record<string,string>={
 TARGET_FARMER_ACTIVE:"對方已啟用專屬農夫。",
 BORROW_DAILY_LIMIT:"今日借運次數已用完。",
 ASSIST_DAILY_LIMIT:"今日協助收成次數已用完。",
 BORROW_FRIEND_COOLDOWN:"24 小時內已對這位仙友借運。",
 ASSIST_FRIEND_COOLDOWN:"24 小時內已協助這位仙友收成。",
 FARM_TALISMAN_PROTECTED:"對方的護田符仍有效。",
 NO_VALID_BORROW_TARGET:"第 2～5 田沒有成熟滿一小時的可借作物。",
 NO_ASSISTABLE_CROPS:"第 1～5 田沒有可協收的成熟作物。",
 FRIEND_DAILY_LIMIT_UNVERIFIED:"尚未核對今日操作上限。",
 MUTUAL_FRIEND_REQUIRED:"目前不是雙向仙友。",
};
export function isCertainFriendRefusal(code:unknown):code is string{
 return typeof code==="string"&&Object.hasOwn(messages,code);
}
export function friendProofReason(code:unknown){return isCertainFriendRefusal(code)?messages[code]:null;}
export function bindOneClickProofRoster(data:FarmFriendsRosterData,value:unknown,pending:ReturnType<FriendOneClickProofTransport["pending"]>):FarmFriendsRosterData{
 const s=object(value);
 if(!s||!count(s.borrowed)||!count(s.assisted)||!count(s.dailyLimit)||s.dailyLimit>512||!Array.isArray(s.friends)||
  s.friends.length!==data.friends.length)throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
 const rows=new Map<string,{farmerActive:boolean;borrowReason:string|null;assistReason:string|null}>();
 for(const raw of s.friends){
  const row=object(raw);
  if(!row||typeof row.id!=="string"||!uuid.test(row.id)||rows.has(row.id)||typeof row.farmerActive!=="boolean"||
    (row.borrowReason!==null&&!isCertainFriendRefusal(row.borrowReason))||
    (row.assistReason!==null&&!isCertainFriendRefusal(row.assistReason)))throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
  rows.set(row.id,{farmerActive:row.farmerActive,borrowReason:row.borrowReason,assistReason:row.assistReason});
 }
 if(s.dailyLimit!==[...rows.values()].filter(row=>!row.farmerActive).length)throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
 const social=object(s.social);
 const verifiedSocial=social&&count(social.points)&&count(social.pointLimit)
   &&social.points<=1040&&[390,455,520,585,650,780,1040].includes(social.pointLimit)
   ? {points:social.points,pointLimit:social.pointLimit}:null;
 return {...data,...verifiedSocial,batchUnlock:readFriendBatchUnlock(s,rows.size),borrowed:s.borrowed,assisted:s.assisted,operationDailyLimit:s.dailyLimit,friends:data.friends.map(friend=>{
  const row=rows.get(friend.id);
  if(!row)throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
  const recover=(k:FriendActionKind)=>!row.farmerActive&&pending.some(p=>p.id===friend.id&&p.kind===k);
  return {...friend,farmerActive:row.farmerActive,
    canBorrow:!row.farmerActive&&row.borrowReason===null,canAssist:!row.farmerActive&&row.assistReason===null,
    borrowDisabledReason:friendProofReason(row.borrowReason),assistDisabledReason:friendProofReason(row.assistReason),
    canRecoverBorrow:recover("BORROW"),canRecoverAssist:recover("ASSIST")};
 })};
}
