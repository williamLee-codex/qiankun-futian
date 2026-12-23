// @vitest-environment jsdom
import {afterEach,it,expect,vi} from "vitest";
import {cleanup,render,screen,waitFor,fireEvent} from "@testing-library/react";
import {FarmTerrace664} from "./terrace664/FarmTerrace664";
import {parseTerraceTalismanIntent,parseTerraceTalismanPanel} from "./terrace664/terrace664Transport";
import type {TerraceTransport} from "./terrace664/terrace664Transport";
const scope={teamId:"493cf0da-ec31-4e32-b736-531430460113",week:"2026-12-21",layer:13};
const snap={status:"ok",snapshot_kind:"native_basic",...scope,cleared_layers:12,buzhou_open:true,slots:[],layers:Array.from({length:12},(_,i)=>({layer:i+1,cleared:true,remaining:0})),quota:{stamp_remaining:2,assist_remaining:0,remaining:2},marks:4,breaks:0,harmony:0,seats:[{seat:1,role:"captain",active:true}]};
afterEach(cleanup);
it("stage13 parser admits exactly approved five and validates authoritative panel only",()=>{
 for(const id of ["T01","T02","T03","T11","T12"])expect(parseTerraceTalismanIntent({scope,id})).toEqual({scope,id});
 for(const id of ["T04","T05","T06","T07","T08","T09","T10"])expect(()=>parseTerraceTalismanIntent({scope,id})).toThrow();
 expect(()=>parseTerraceTalismanPanel({status:"ok",...scope,bag:{T05:1},effects:[{id:"T05",name:"x",remaining:1}]})).toThrow();
});
it("requires native Gonggong panel phase; five approved effects and direct event require open stage13 authority",async()=>{
 const bag=Object.fromEntries(Array.from({length:12},(_,i)=>["T"+String(i+1).padStart(2,"0"),1]));
 const transport={read:vi.fn(async()=>snap),talismanPanel:vi.fn(async()=>({status:"ok",...scope,bag,effects:[]})),pendingTalisman:vi.fn(async()=>null),gonggongPanel:vi.fn(async()=>({status:"ok",...scope,open:true,remaining:2})),pendingGonggong:vi.fn(async()=>null),event:vi.fn(async()=>({status:"none",remaining:1})),pendingEvent:vi.fn(async()=>null),gonggong:vi.fn(),strike:vi.fn(),activate:vi.fn(async()=>({status:"ok"})),useDamage:vi.fn(),boards:vi.fn(),quests:vi.fn()} as TerraceTransport;
 const view=render(<FarmTerrace664 transport={transport} manualOnly talismanEnabled eventEnabled assetBase="/"/>);
 await waitFor(()=>expect(transport.talismanPanel).toHaveBeenCalled());
 fireEvent.click(screen.getByRole("tab",{name:"天工靈符"}));
 expect(screen.queryByRole("list",{name:"靈符背包"})).toBeNull();
 view.rerender(<FarmTerrace664 transport={transport} manualOnly talismanEnabled eventEnabled gonggongEnabled assetBase="/"/>);
 const list=await screen.findByRole("list",{name:"靈符背包"});
 const buttons=list.querySelectorAll("button");
 await waitFor(()=>expect(buttons[2].disabled).toBe(false));
 expect([...buttons].map(x=>x.disabled)).toEqual([false,false,false,true,true,true,true,true,true,true,false,false]);
 fireEvent.click(buttons[1]);
 await waitFor(()=>expect(transport.activate).toHaveBeenCalledWith({scope,id:"T02",requestId:expect.any(String)}));
 expect(transport.event).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("tab",{name:"天道事件"}));
 const daily=screen.getByRole("button",{name:"飲用靈泉"}) as HTMLButtonElement;await waitFor(()=>expect(daily.disabled).toBe(false));fireEvent.click(daily);await waitFor(()=>expect(transport.event).toHaveBeenCalledWith({ambient:"ambient-01",scope,requestId:expect.any(String)}));
});
