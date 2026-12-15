import {expect,it,vi} from "vitest";
import {queryAuthorizedRosterStatus,parseRosterStatusIds} from "./farm-v2-friend-roster-status";
const id=(n:number)=>"02000000-0000-4000-a100-"+String(n).padStart(12,"0");
const on=id(1),qualifiedOff=id(2),notYet=id(3),missing=id(4),unknown=id(5),owner=id(90),outside=id(99);
const a=(ids:string[])=>({friends:ids.map(id=>({id,displayName:"Verified label",targetPaidCrystals:999999}))});
const raw=(id:string,fields:unknown,farmerSwitches:unknown)=>({id,fields,farmerSwitches,private:"never return"});
const defaults=(selected=[on,qualifiedOff,notYet,missing,unknown])=>{
 const readRoster=vi.fn(async()=>a(selected));
 const readPaid=vi.fn(async(id:string)=>({allowed:true,targetPaidCrystals:id===notYet?300:999}));
 const farmRows=vi.fn(async()=>[
  raw(on,[true,true,true,true,false,true],[false,true,false,false,false,false]),
  raw(qualifiedOff,[true,false,null,true,true,true],Array(6).fill(false)),
  raw(notYet,Array(6).fill(true),Array(6).fill(true)),
  raw(unknown,[true,false,false,false,false,true],[true,3,0,undefined,null,{}].map(x=>x===true?null:x)),
 ]);
 return {readRoster,readPaid,farmRows};
};
it("uses verified entitlement and persisted switches, keeping an unverified field or account unknown",async()=>{
 const d=defaults();
 const out=await queryAuthorizedRosterStatus({viewer:owner,ids:[on,qualifiedOff,notYet,missing,unknown]},d);
 expect(out).toEqual({friends:[
  {id:on,farmerActive:true,unlockedFields:[true,true,true,true,false,true]},
  {id:qualifiedOff,farmerActive:false,unlockedFields:[true,false,null,true,true,true]},
  {id:notYet,farmerActive:false,unlockedFields:[true,true,true,true,true,false]},
  {id:missing,farmerActive:null,unlockedFields:[null,null,null,null,null,null]},
  {id:unknown,farmerActive:null,unlockedFields:[true,false,false,false,false,true]},
 ]});
 expect(d.readRoster).toHaveBeenCalledTimes(2);
 expect(d.farmRows).toHaveBeenCalledWith([on,qualifiedOff,notYet,missing,unknown]);
});
it("rejects an unlisted, stale or self-selected identity before disclosing status",async()=>{
 for(const target of [outside,owner]){
  const d=defaults();await expect(queryAuthorizedRosterStatus({viewer:owner,ids:[target]},d)).rejects.toThrow("FRIEND_NOT_ALLOWED");
  expect(d.readPaid).not.toHaveBeenCalled();expect(d.farmRows).not.toHaveBeenCalled();
 }
 const stale=defaults([on]);
 stale.readRoster.mockResolvedValueOnce(a([on])).mockResolvedValueOnce(a([]));
 await expect(queryAuthorizedRosterStatus({viewer:owner,ids:[on]},stale)).rejects.toThrow("FRIEND_NOT_ALLOWED");
});
it("rejects uncertain per-friend authorization before reading any Farm status",async()=>{
 const d=defaults([on]);d.readPaid.mockResolvedValueOnce({allowed:false,targetPaidCrystals:999});
 await expect(queryAuthorizedRosterStatus({viewer:owner,ids:[on]},d)).rejects.toThrow("FRIEND_NOT_ALLOWED");
 expect(d.farmRows).not.toHaveBeenCalled();
});
it("accepts a bounded distinct set only, with no extra selectors",()=>{
 expect(parseRosterStatusIds({ids:on+','+notYet})).toEqual([on,notYet]);
 for(const q of [{ids:[on]},{ids:on+','+on},{ids:on+', '},{ids:on,field:6},{ids:Array.from({length:16},(_,n)=>id(n)).join(',')},{}])
  expect(()=>parseRosterStatusIds(q)).toThrow("INVALID_FRIEND_REQUEST");
});
