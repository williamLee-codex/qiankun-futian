import type { FarmFriendsRosterRow } from "./friendsRosterModel";

const obj=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
const known=(x:unknown):x is boolean|null=>x===null||typeof x==="boolean";
const unavailable=()=>new Error("FARM_ROSTER_STATUS_UNAVAILABLE");
export type ReleasedRosterStatus=ReadonlyMap<string,{farmerActive:boolean|null;lands:readonly (boolean|null)[]}>;
/** Do not render any state that was not returned for this exact visible page. */
export function readReleasedRosterStatus(input:unknown,requested:readonly string[]):ReleasedRosterStatus{
 const raw=obj(input);
 if(!raw||Object.keys(raw).length!==1||!Array.isArray(raw.friends)||!requested.length||requested.length>15||
    raw.friends.length!==requested.length||new Set(requested).size!==requested.length)throw unavailable();
 const knownIds=new Set(requested);
 const result=new Map<string,{farmerActive:boolean|null;lands:readonly (boolean|null)[]}>();
 for(const value of raw.friends){
  const r=obj(value);
  if(!r||Object.keys(r).length!==3||typeof r.id!=="string"||!knownIds.has(r.id)||result.has(r.id)||
   !known(r.farmerActive)||!Array.isArray(r.unlockedFields)||r.unlockedFields.length!==6||!r.unlockedFields.every(known))
   throw unavailable();
  result.set(r.id,{farmerActive:r.farmerActive,lands:[...r.unlockedFields]});
 }
 return result;
}
export function attachReleasedStatus(row:FarmFriendsRosterRow,status:ReleasedRosterStatus|undefined):FarmFriendsRosterRow{
 const known=status?.get(row.id);
 if(!known)return row;
 // The read-only projection may lag the operation eligibility response or
 // arrive first. An enabled farmer in either verified view closes mutations.
 const farmer=known.farmerActive===true||row.farmerActive===true
    ?true:known.farmerActive??row.farmerActive;
 return {...row,farmerActive:farmer,lands:known.lands,
   ...(farmer===true?{canBorrow:false,canAssist:false,
     ...row.canRecoverBorrow!==undefined&&{canRecoverBorrow:false},
     ...row.canRecoverAssist!==undefined&&{canRecoverAssist:false}}:{})};
}
