import {expect,it,vi} from "vitest";
import {terrace664Transport} from "./farmTerrace664Transport";

const scope={teamId:'team-a',week:'2026-12-14',layer:1};
const mountainScope={...scope,layer:13};

it("uses identical body and HTTP request IDs on all four POST paths, with no write when scope is absent",async()=>{
 const request=vi.fn(async()=>({status:"ok"}));
 const t=terrace664Transport(request,()=>"generated");
 await expect(t.gonggong({requestId:"missing"})).rejects.toThrow("FARM_TERRACE_SCOPE_REQUIRED");
 await t.strike({requestId:"A",slot:10,auto:false,scope});
 await t.activate({requestId:"B",id:"T01",scope});
 await t.useDamage({requestId:"C",id:"T04",slot:10,scope});
 await t.gonggong({requestId:"D",scope:mountainScope});
 expect(request.mock.calls).toEqual([["farm/v2/terrace/grid/tap","POST",{requestId:"A",slot:10,auto:false,scope},"A"],
  ["farm/v2/terrace/grid/talisman","POST",{requestId:"B",id:"T01",scope},"B"],
  ["farm/v2/terrace/grid/talisman/damage","POST",{requestId:"C",id:"T04",slot:10,scope},"C"],
  ["farm/v2/terrace/grid/gonggong","POST",{requestId:"D",scope:mountainScope},"D"]]);
});

it("coalesces a concurrent duplicate and retains the ID after lost reply and unconfirmed until terminal acknowledgement",async()=>{
 const request=vi.fn()
  .mockRejectedValueOnce(new Error("offline"))
  .mockResolvedValueOnce({status:"unconfirmed"})
  .mockResolvedValue({status:"ok"});
 const t=terrace664Transport(request,()=>"generated");
 const strike=(requestId:string,slot=1,context=scope)=>t.strike({requestId,scope:context,slot,auto:false});
 const first=strike("first");
 expect(strike("duplicate")).toBe(first);
 await expect(first).rejects.toThrow("offline");
 await strike("retry-ambiguous");
 await strike("retry-terminal");
 await strike("next");
 expect(request.mock.calls.map(args=>args[3])).toEqual(["first","first","first","next"]);
});

it("does not reuse an ambiguous command ID across changed team, layer, week, slot or action",async()=>{
 const request=vi.fn(async()=>({status:"unconfirmed"}));
 const id=vi.fn().mockReturnValueOnce("room-b").mockReturnValueOnce("layer").mockReturnValueOnce("week").mockReturnValueOnce("slot").mockReturnValueOnce("action");
 const t=terrace664Transport(request,id);
 const strike=(slot:number,context=scope)=>t.strike({requestId:"seen",scope:context,slot,auto:false});
 await strike(1);
 await strike(1,{...scope,teamId:"team-b"});
 await strike(1,{...scope,layer:2});
 await strike(1,{...scope,week:"2026-12-21"});
 await strike(2);
 await t.gonggong({requestId:"seen",scope:mountainScope});
 expect(request.mock.calls.map(args=>(args as unknown[])[3])).toEqual(["seen","room-b","layer","week","slot","action"]);
});

it("keeps the Gonggong receipt scope separate from the last terrace", async () => {
  const request = vi.fn().mockResolvedValue({status:"ok"});
  const api = terrace664Transport(request, () => "stable-key");
  const scope = {teamId:"team-a", week:"2026-12-14", layer:13};
  await expect(api.gonggong({requestId:"gonggong-key",scope})).resolves.toEqual({status:"ok"});
  expect(request.mock.calls[0]?.[2]).toMatchObject({scope,requestId:"gonggong-key"});
  await expect(api.strike({requestId:"strike",scope,slot:1,auto:false})).rejects.toThrow("FARM_TERRACE_SCOPE_REQUIRED");
  await expect(api.gonggong({requestId:"wrong-layer",scope:{...scope,layer:12}})).rejects.toThrow("FARM_TERRACE_SCOPE_REQUIRED");
});

it("reads the authoritative fixed grid with a plain GET and no scope", async () => {
  const request = vi.fn().mockResolvedValue({status:"ok"});
  const api = terrace664Transport(request, () => "generated");
  await api.fixedGrid!();
  expect(request.mock.calls).toEqual([["farm/v2/terrace/grid/fixed-grid","GET"]]);
});
