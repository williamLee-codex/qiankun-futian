// @vitest-environment jsdom
import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,waitFor,fireEvent} from "@testing-library/react";
import {FarmTerrace664} from "./terrace664/FarmTerrace664";
import {createFarmV2Api} from "./farmV2ApiClient";
import {parseGonggongPanel,parseNativeGonggongReceipt} from "./terrace664/terrace664Transport";
import type {TerraceTransport} from "./terrace664/terrace664Transport";
const scope={teamId:"493cf0da-ec31-4e32-b736-531430460113",week:"2026-12-21",layer:13};
const snap={status:"ok",snapshot_kind:"native_basic",...scope,layer:12,cleared_layers:12,buzhou_open:false,slots:[],layers:Array.from({length:12},(_,i)=>({layer:i+1,cleared:true,remaining:0})),quota:{stamp_remaining:2,assist_remaining:0,remaining:2},marks:4,breaks:0,harmony:0,seats:[{seat:1,role:"captain",active:true}]};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("native Gonggong differential",()=>{
it("requires authoritative layer13 scope, open status, correct quota and native receipt",()=>{
 expect(parseGonggongPanel({status:"ok",...scope,open:true,remaining:2})).toEqual({...scope,open:true,remaining:2});
 expect(()=>parseGonggongPanel({status:"ok",...scope,layer:12,open:true,remaining:2})).toThrow();
 expect(()=>parseGonggongPanel({status:"ok",...scope,open:true,remaining:4})).toThrow();
 expect(parseNativeGonggongReceipt({status:"ok",damage:62,marks:3})).toEqual({status:"ok",damage:62,marks:3});
 for(const result of [{status:"ok",damage:29,marks:3},{status:"ok",damage:62,marks:0},{status:"unconfirmed"}])expect(()=>parseNativeGonggongReceipt(result)).toThrow();
});
it("recovers exact request ID after remount and rejects competing uncertain scope",async()=>{
 const store=new Map<string,string>(), ids:string[]=[];
 vi.stubGlobal("location",{origin:"https://farm.example"});
 vi.stubGlobal("sessionStorage",{getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>store.set(key,value)});
 vi.stubGlobal("fetch",vi.fn(async(url:string,options:RequestInit)=>{
  if(url.endsWith("/session"))return Response.json({userId:"actor",sessionToken:"cookie-session",reauthenticateUrl:"https://farm.example/launch"});
  if(url.endsWith("/capabilities"))return Response.json({terrace:{gonggongLive:true}});
  const body=JSON.parse(options.body as string),headers=options.headers as Record<string,string>;
  ids.push(headers["x-request-id"]);expect(body).toEqual({scope,requestId:ids.at(-1)});
  if(ids.length===1)return Response.json({error:"unconfirmed"},{status:503});
  if(ids.length===2)return Response.json({status:"ok",damage:0,marks:0});
  return Response.json({status:"ok",damage:62,marks:3});
 }));
 const api=()=>createFarmV2Api({baseUrl:"https://farm.example/api/farm-backend/",launchToken:"browser-session"});
 const a=api();expect((await a.readHallCapabilities()).gonggongLive).toBe(true);
 await expect(a.terraceManualGrid.gonggong({scope,requestId:"a"})).rejects.toThrow();
 const b=api();expect(await b.terraceManualGrid.pendingGonggong!()).toEqual(scope);
 await expect(b.terraceManualGrid.gonggong({scope:{...scope,week:"2026-12-28"},requestId:"b"})).rejects.toThrow("FARM_GONGGONG_PENDING");
 await expect(b.terraceManualGrid.gonggong({scope,requestId:"c"})).rejects.toThrow();
 await expect(b.terraceManualGrid.gonggong({scope,requestId:"d"})).resolves.toMatchObject({status:"ok",damage:62,marks:3});
 expect(new Set(ids).size).toBe(1);expect(await b.terraceManualGrid.pendingGonggong!()).toBeNull();
});
it("keeps button hidden with capability closed and reads true phase from independent panel",async()=>{
 const panel=vi.fn(async()=>({status:"ok",...scope,open:true,remaining:2}));
 const transport={read:vi.fn(async()=>snap),gonggongPanel:panel,pendingGonggong:vi.fn(async()=>null),gonggong:vi.fn(async()=>({status:"ok",damage:62,marks:3})),strike:vi.fn(),activate:vi.fn(),useDamage:vi.fn(),boards:vi.fn(),quests:vi.fn()} as TerraceTransport;
 const view=render(<FarmTerrace664 transport={transport} manualOnly assetBase="/"/>);
 await waitFor(()=>expect(transport.read).toHaveBeenCalled());
 expect(panel).not.toHaveBeenCalled();expect(screen.queryByRole("button",{name:"敲擊共工神石"})).toBeNull();
 view.rerender(<FarmTerrace664 transport={transport} manualOnly gonggongEnabled assetBase="/"/>);
 fireEvent.click(screen.getByRole("tab",{name:"共工神石"}));
 const button=await screen.findByRole("button",{name:"敲擊共工神石"}) as HTMLButtonElement;
 await waitFor(()=>expect(button.disabled).toBe(false));fireEvent.click(button);
 await waitFor(()=>expect(transport.gonggong).toHaveBeenCalledWith({scope,requestId:expect.any(String)}));
 expect(await screen.findByText("共工神石：破障 62、印記 +3")).toBeTruthy();
});
});
