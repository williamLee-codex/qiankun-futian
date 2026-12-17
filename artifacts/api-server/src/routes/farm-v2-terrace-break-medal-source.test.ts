import {expect,it,vi} from "vitest";
import {terraceBreakMedalSource} from "./farm-v2-terrace-grid-quests";
const actor="d2000000-0000-4000-8000-000000000001";
const other="d2000000-0000-4000-8000-000000000002";
const positive={authority:"eligible_settled_break_championships",actorId:actor,wins:2};
const on=()=>({FARM_V2_TERRACE_BREAK_MEDALS_READ_V1:"1"});
it("only reads a verified native historical source and scopes the caller",async()=>{
 const q=vi.fn<Parameters<typeof terraceBreakMedalSource>[0]>();
 expect(await terraceBreakMedalSource(q,()=>({}))(actor)).toBeNull();
 expect(q).not.toHaveBeenCalled();
 q.mockResolvedValueOnce({rows:[{ready:false}]});
 expect(await terraceBreakMedalSource(q,on)(actor)).toBeNull();
 expect(q).toHaveBeenCalledTimes(1);
 q.mockResolvedValueOnce({rows:[{ready:true}]}).mockResolvedValueOnce({rows:[{result:positive}]});
 expect(await terraceBreakMedalSource(q,on)(actor)).toEqual(positive);
 expect(q.mock.lastCall?.[1]).toEqual([actor]);
});
it("does not substitute zero for an absent, unfinalized, duplicated or foreign source",async()=>{
 const q=vi.fn<Parameters<typeof terraceBreakMedalSource>[0]>();
 for(const rows of [[{result:null}],[{result:{...positive,actorId:other}}],[{result:positive},{result:positive}]]){
  q.mockResolvedValueOnce({rows:[{ready:true}]}).mockResolvedValueOnce({rows});
  expect(await terraceBreakMedalSource(q,on)(actor)).toBeNull();
 }
});
