// @vitest-environment jsdom
import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,waitFor,fireEvent} from "@testing-library/react";
import {FarmTerrace664} from "./terrace664/FarmTerrace664";
import {createFarmV2Api} from "./farmV2ApiClient";
import {parseTerraceTalismanPanel,parseTerraceTalismanReceipt} from "./terrace664/terrace664Transport";
import type {TerraceTransport} from "./terrace664/terrace664Transport";
const scope={teamId:"493cf0da-ec31-4e32-b736-531430460113",week:"2026-12-21",layer:1};
const snap={status:"ok",snapshot_kind:"native_basic",...scope,cleared_layers:0,buzhou_open:false,slots:Array.from({length:16},(_,slot)=>({slot,row:Math.floor(slot/4),col:slot%4,material:"soil",barrier:120,cleared:false})),layers:Array.from({length:12},(_,i)=>({layer:i+1,cleared:false,remaining:120})),quota:{stamp_remaining:2,assist_remaining:3,remaining:5},marks:4,breaks:0,harmony:0,seats:[{seat:1,role:"captain",active:true}]};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("native talisman differential",()=>{
it("validates scope, inventory, queued fruit and malformed acknowledgements",()=>{
 expect(parseTerraceTalismanPanel({status:"ok",...scope,bag:{T07:1},effects:[]})).toEqual({...scope,bag:{T07:1},effects:[]});
 expect(()=>parseTerraceTalismanPanel({status:"ok",...scope,bag:{T07:-1},effects:[]})).toThrow();
 expect(()=>parseTerraceTalismanReceipt({status:"ok"},{scope,id:"T07"})).toThrow();
 expect(parseTerraceTalismanReceipt({status:"ok",activation:"queued",layer:1},{scope,id:"T07"})).toEqual({status:"ok",activation:"queued"});
 expect(parseTerraceTalismanReceipt({status:"ok",targets:[{slot:2,damage:400,barrier_left:0,cleared:true}],marks:0,damage:400},{scope,id:"T04",slot:2})).toMatchObject({status:"ok",targets:[{slot:2,damage:400}]});
 expect(()=>parseTerraceTalismanReceipt({status:"ok",targets:[{slot:3,damage:400,barrier_left:0,cleared:true}],marks:0},{scope,id:"T04",slot:2})).toThrow();
});
it("retains original request across remount and refuses another talisman while unknown",async()=>{
 const store=new Map<string,string>(), ids:string[]=[];
 vi.stubGlobal("location",{origin:"https://farm.example"});
 vi.stubGlobal("sessionStorage",{getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>store.set(key,value)});
 vi.stubGlobal("fetch",vi.fn(async(url:string,options:RequestInit)=>{
  if(url.endsWith("/session"))return Response.json({userId:"actor",sessionToken:"cookie-session",reauthenticateUrl:"https://farm.example/launch"});
  if(url.endsWith("/capabilities"))return Response.json({terrace:{talismanLive:true}});
  const body=JSON.parse(options.body as string), headers=options.headers as Record<string,string>;
  ids.push(headers["x-request-id"]); expect(body.requestId).toBe(ids.at(-1));expect(body.scope).toEqual(scope);
  if(ids.length===1)return Response.json({error:"unconfirmed"},{status:503});
  if(ids.length===2)return Response.json({status:"ok"});
  return Response.json({status:"ok",activation:"queued",layer:1});
 }));
 const api=()=>createFarmV2Api({baseUrl:"https://farm.example/api/farm-backend/",launchToken:"browser-session"});
 const a=api();expect((await a.readHallCapabilities()).talismanLive).toBe(true);
 await expect(a.terraceManualGrid.activate({scope,id:"T07",requestId:"a"})).rejects.toThrow();
 const b=api();expect(await b.terraceManualGrid.pendingTalisman!()).toEqual({scope,id:"T07"});
 await expect(b.terraceManualGrid.activate({scope,id:"T01",requestId:"b"})).rejects.toThrow("FARM_TALISMAN_PENDING");
 await expect(b.terraceManualGrid.activate({scope,id:"T07",requestId:"c"})).rejects.toThrow();
 await expect(b.terraceManualGrid.activate({scope,id:"T07",requestId:"d"})).resolves.toMatchObject({status:"ok",activation:"queued"});
 expect(new Set(ids).size).toBe(1);expect(await b.terraceManualGrid.pendingTalisman!()).toBeNull();
});
it("only shows usable authoritative bag with matching scope and capability",async()=>{
 const panel=vi.fn(async()=>({status:"ok",...scope,bag:{T07:1},effects:[]}));
 const transport={read:vi.fn(async()=>snap),talismanPanel:panel,pendingTalisman:vi.fn(async()=>null),strike:vi.fn(),activate:vi.fn(async()=>({status:"ok",activation:"queued",layer:1})),useDamage:vi.fn(),gonggong:vi.fn(),boards:vi.fn(),quests:vi.fn()} as TerraceTransport;
 const view=render(<FarmTerrace664 transport={transport} manualOnly assetBase="/"/>);
 await waitFor(()=>expect(screen.getAllByRole("gridcell")).toHaveLength(16));expect(panel).not.toHaveBeenCalled();
 view.rerender(<FarmTerrace664 transport={transport} manualOnly talismanEnabled assetBase="/"/>);
 fireEvent.click(screen.getByRole("tab",{name:"天工靈符"}));
 await screen.findByRole("list",{name:"靈符背包"});
 // Use the rule ID instead of hard-coding localized name if the official name differs.
 const bag=screen.getByRole("list",{name:"靈符背包"});const buttons=bag.querySelectorAll("button");
 expect(buttons).toHaveLength(12);expect(buttons[0].disabled).toBe(true);
 await waitFor(()=>expect(buttons[6].disabled).toBe(false));fireEvent.click(buttons[6]);
 await waitFor(()=>expect(transport.activate).toHaveBeenCalledWith({scope,id:"T07",requestId:expect.any(String)}));
 expect(await screen.findByText("已排定本層果實獎勵，破障後結算")).toBeTruthy();
});
});
