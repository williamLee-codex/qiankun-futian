import {expect,it} from "vitest";
import {readReleasedRosterStatus,attachReleasedStatus} from "./farmReleasedRosterStatus";
import type {FarmFriendsRosterRow} from "./friendsRosterModel";
const id="02000000-0000-4000-a100-000000000001", other="02000000-0000-4000-a100-000000000002";
const row:FarmFriendsRosterRow={id,displayName:"小仙友",relationship:"雙向好友",avatarPath:null,
 farmerActive:null,lands:Array(6).fill(null),active:Array(7).fill(null),activeDays:0,lastFarmLogin:null,canBorrow:false,canAssist:false};
it("renders verified booleans but never makes a disabled operation available",()=>{
 const known={farmerActive:true,unlockedFields:[true,true,false,false,null,true]};
 const projection=readReleasedRosterStatus({friends:[{id,...known}]},[id]);
 expect(attachReleasedStatus(row,projection)).toEqual({...row,farmerActive:true,lands:known.unlockedFields});
 expect(attachReleasedStatus({...row,id:other},projection).farmerActive).toBeNull();
});
it("keeps the whole page unknown when the server supplies a mismatched row, malformed flag or extra field",()=>{
 const known={id,farmerActive:false,unlockedFields:[true,true,false,false,null,true]};
 for(const friends of [[{...known,id:other}],[{...known,farmerActive:1}],[{...known,unlockedFields:[1,2,3,4,5,6]}],[{...known,email:"hidden@example.com"}],[known,known],[]]){
  expect(()=>readReleasedRosterStatus({friends},[id])).toThrow("FARM_ROSTER_STATUS_UNAVAILABLE");
 }
});
it("rejects operation on farmer-status disagreement regardless of which verified view arrived last",()=>{
 const withActions={...row,farmerActive:false,canBorrow:true,canAssist:true,canRecoverBorrow:true,canRecoverAssist:true};
 const on=readReleasedRosterStatus({friends:[{id,farmerActive:true,unlockedFields:[true,true,true,false,false,false]}]},[id]);
 const off=readReleasedRosterStatus({friends:[{id,farmerActive:false,unlockedFields:[true,true,true,false,false,false]}]},[id]);
 const releasedOn=attachReleasedStatus(withActions,on);
 const transactionOn=attachReleasedStatus({...withActions,farmerActive:true},off);
 for(const actual of [releasedOn,transactionOn]){
  expect(actual.farmerActive).toBe(true);
  expect(actual.canBorrow).toBe(false);
  expect(actual.canAssist).toBe(false);
  expect(actual.canRecoverBorrow).toBe(false);
  expect(actual.canRecoverAssist).toBe(false);
 }
 expect(attachReleasedStatus(withActions,off).canAssist).toBe(true);
 expect(releasedOn.lands[5]).toBe(false);
});
