import {expect,it} from "vitest";
import {readReleasedFriendsData} from "./farmReleasedFriendsData";
import {assertFriendBatchReceipt,readFriendBatchUnlock,assertFriendOneClickReceipt,bindOneClickProofRoster,farmOneClickBrowserProofAllowed} from "./farmFriendProofContract";
const id="00000000-0000-4000-a100-000000000011", removed="00000000-0000-4000-a100-000000000099";
const url=new URL("http://127.0.0.1:5111/api/");
it("does not expose the isolated one-click adapter on public, remote or unrelated providers",()=>{
 expect(farmOneClickBrowserProofAllowed("1",url.origin,url)).toBe(true);
 expect(farmOneClickBrowserProofAllowed(undefined,url.origin,url)).toBe(false);
 expect(farmOneClickBrowserProofAllowed("1","https://www.yuceluopan.com",url)).toBe(false);
 const outside=new URL("https://www.yuceluopan.com/api/farm-backend/");
 expect(farmOneClickBrowserProofAllowed("1",outside.origin,outside)).toBe(false);
});
it("keeps possible actions aligned with the current verified roster and shows a replay option for pending original requests",()=>{
 const data=readReleasedFriendsData({friends:[{id, displayName:"合成仙友"}]});
 const snap={dailyLimit:1,borrowed:1,assisted:0,friends:[{id,farmerActive:false,borrowReason:"BORROW_FRIEND_COOLDOWN",assistReason:null}]};
 const view=bindOneClickProofRoster(data,snap,[{id,kind:"BORROW"}]);
 expect(view.friends[0]).toMatchObject({canBorrow:false,canRecoverBorrow:true,canAssist:true,farmerActive:false});
 expect(()=>bindOneClickProofRoster(data,{...snap,dailyLimit:9},[])).toThrow();
 expect(()=>bindOneClickProofRoster(data,{...snap,friends:[{...snap.friends[0],id:removed}]},[])).toThrow();
 expect(()=>bindOneClickProofRoster(data,{...snap,friends:[{...snap.friends[0],borrowReason:"unexpected"}]},[])).toThrow();
});
it("does not treat a mismatched request, malformed or field 6 receipt as proof of settlement",()=>{
 expect(assertFriendOneClickReceipt({kind:"ASSIST",successful:true,landIds:[1,2,5]},"ASSIST").landIds).toEqual([1,2,5]);
 expect(()=>assertFriendOneClickReceipt({kind:"BORROW",successful:true,landIds:[1]},"BORROW")).toThrow();
 expect(()=>assertFriendOneClickReceipt({kind:"ASSIST",successful:true,landIds:[6]},"ASSIST")).toThrow();
 expect(()=>assertFriendOneClickReceipt({kind:"BORROW",successful:true,landIds:[3,3]},"BORROW")).toThrow();
 expect(()=>assertFriendOneClickReceipt({kind:"ASSIST",successful:true,landIds:[3]},"BORROW")).toThrow();
 expect(()=>assertFriendOneClickReceipt({kind:"ASSIST",successful:false,landIds:[3]},"ASSIST")).toThrow();
});
it("shows social points only from a verified test snapshot and preserves earned points when capacity drops",()=>{
 const data=readReleasedFriendsData({friends:[{id,displayName:"青塵仙友"}]});
 const valid={dailyLimit:1,borrowed:0,assisted:0,friends:[{id,farmerActive:false,borrowReason:null,assistReason:null}]};
 expect(bindOneClickProofRoster(data,{...valid,social:{points:450,pointLimit:390}},[])).toMatchObject({points:450,pointLimit:390});
 expect(bindOneClickProofRoster(data,{...valid,social:{points:1,pointLimit:9999}},[])).toMatchObject({points:null,pointLimit:null});
 expect(bindOneClickProofRoster(data,valid,[])).toMatchObject({points:null,pointLimit:null});
});

it("treats thresholds and counts as verified only when the full roster agrees",()=>{
 const unlock={batchUnlock:{effectiveFriendCount:30,required:{ASSIST:30,BORROW:50}}};
 expect(readFriendBatchUnlock(unlock,30)).toEqual({effectiveFriendCount:30,required:{ASSIST:30,BORROW:50}});
 expect(readFriendBatchUnlock(unlock,29)).toBeNull();
 expect(readFriendBatchUnlock({batchUnlock:{effectiveFriendCount:30,required:{ASSIST:0,BORROW:0}}},30)).toBeNull();
});
it("never takes an incomplete or malformed batch receipt as confirmed completion",()=>{
 const receipt={status:"pending",successful:2,skipped:1,failed:0,pending:4};
 expect(assertFriendBatchReceipt(receipt)).toEqual(receipt);
 expect(()=>assertFriendBatchReceipt({...receipt,status:"complete"})).toThrow("FRIEND_BATCH_RECEIPT_UNCONFIRMED");
 expect(()=>assertFriendBatchReceipt({...receipt,pending:-1})).toThrow("FRIEND_BATCH_RECEIPT_UNCONFIRMED");
});
