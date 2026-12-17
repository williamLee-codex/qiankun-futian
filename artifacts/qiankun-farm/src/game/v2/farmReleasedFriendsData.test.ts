import {expect,it} from "vitest";
import {readReleasedFriendsData} from "./farmReleasedFriendsData";
const id="10000000-0000-4000-8000-000000000007";
it("shows only authoritative mutual roster names, no unsupported stats",()=>{
 const when=Date.parse("2026-12-13T20:55:00Z");
 const result=readReleasedFriendsData({friends:[{id,displayName:" 明月仙友 ",email:"private@example.test",activeDays:7}]},when);
 expect(result.friends).toMatchObject([{id,displayName:"明月仙友",relationship:"雙向好友",farmerActive:null,canBorrow:false,canAssist:false,active:Array(7).fill(null),lands:Array(6).fill(null)}]);
 expect(result.operationDailyLimit).toBeNull();expect(result.capacity).toBeNull();expect(result.points).toBeNull();
 expect(result.farmDates.at(-1)).toBe("2026-12-13");
 expect(JSON.stringify(result)).not.toContain("private@example.test");
});
it("does not invent friend names or collapse a malformed response into empty",()=>{
 expect(readReleasedFriendsData({friends:[{id}]}).friends[0].displayName).toBe("暱稱未同步");
 expect(readReleasedFriendsData({friends:[]}).friends).toEqual([]);
 expect(()=>readReleasedFriendsData({})).toThrow();
 expect(()=>readReleasedFriendsData({friends:[{id},{id,displayName:"non-authoritative"}]})).toThrow();
 expect(()=>readReleasedFriendsData({friends:[{id:"<not an id>"}]})).toThrow();
});
it("accepts the roster whether the platform returns it bare or enveloped",()=>{
 const when=Date.parse("2026-12-13T20:55:00Z");
 for(const raw of [
  [{id,displayName:"明月仙友"}],
  {data:{friends:[{id,displayName:"明月仙友"}]}},
  {result:{friends:[{id,displayName:"明月仙友"}]}},
  {data:[{id,displayName:"明月仙友"}]},
 ]) expect(readReleasedFriendsData(raw,when).friends[0]).toMatchObject({id,displayName:"明月仙友"});
});

it("keeps an authoritative empty roster distinct from an unreadable one",()=>{
 expect(readReleasedFriendsData({friends:[]}).friends).toEqual([]);
 expect(readReleasedFriendsData({data:{friends:[]}}).friends).toEqual([]);
 expect(()=>readReleasedFriendsData({data:{}})).toThrow();
 expect(()=>readReleasedFriendsData(null)).toThrow();
});
