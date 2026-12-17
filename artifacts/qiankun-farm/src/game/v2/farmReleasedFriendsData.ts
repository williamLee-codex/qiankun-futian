import type {FarmFriendsRosterData,FarmFriendsRosterRow} from "./friendsRosterModel";

const DAY=86_400_000, TAIPEI_SHIFT=3*3_600_000; // UTC+8 with the farm's 05:00 day cutover.
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function record(value:unknown) {return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;}
/** The roster arrives either bare or wrapped by the platform envelope; only a missing collection is a failure. */
function friendList(value:unknown):unknown[]|null {
 if(Array.isArray(value))return value;
 const holder=record(value);
 if(!holder)return null;
 if(Array.isArray(holder.friends))return holder.friends;
 for(const key of ["data","result"] as const) if(key in holder){const nested=friendList(holder[key]);if(nested)return nested;}
 return null;
}
export const emptyReleasedFriends:FarmFriendsRosterData={friends:[],farmDates:[],capacity:null,points:null,pointLimit:null,invited:null,
 visited:null,borrowed:null,assisted:null,operationDailyLimit:null,invitationEnabled:false};
export function readReleasedFriendsData(raw:unknown,now=Date.now()):FarmFriendsRosterData {
 const list=friendList(raw);
 if(!list||list.length>512)throw new Error("FARM_ROSTER_UNAVAILABLE");
 const ids=new Set<string>();
 const friends=list.map((value):FarmFriendsRosterRow=>{
  const row=record(value);
  if(typeof row?.id!=="string"||!idPattern.test(row.id))throw new Error("FARM_ROSTER_UNAVAILABLE");
  const id=row.id.toLowerCase();
  if(ids.has(id))throw new Error("FARM_ROSTER_UNAVAILABLE");
  ids.add(id);
  const name=typeof row.displayName==="string"&&row.displayName.length<=512?row.displayName.trim():"";
  return {id,displayName:name||"暱稱未同步",relationship:"雙向好友",avatarPath:null,farmerActive:null,
    lands:Array(6).fill(null),active:Array(7).fill(null),activeDays:0,lastFarmLogin:null,canBorrow:false,canAssist:false};
 });
 const farmDates=Array.from({length:7},(_,i)=>new Date(now+TAIPEI_SHIFT-(6-i)*DAY).toISOString().slice(0,10));
 return {...emptyReleasedFriends,friends,farmDates};
}
