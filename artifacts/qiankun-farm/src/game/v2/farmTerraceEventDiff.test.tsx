// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FarmTerrace664 } from "./terrace664/FarmTerrace664";
import { createFarmV2Api } from "./farmV2ApiClient";
import { parseGonggongOutcome,parseTerraceEventOutcome } from "./terrace664/terrace664Transport";
import type { TerraceEventIntent, TerraceTransport } from "./terrace664/terrace664Transport";

const scope={teamId:"493cf0da-ec31-4e32-b736-531430460113",week:"2026-12-21",layer:1};
const intent:TerraceEventIntent={scope,ambient:"ambient-01"};
const receipt={status:"ok",remaining:1,event:{event_id:"389972d2-91b4-4d7b-a4dc-42d64bcbd174",tier:1,sprite_code:"initial-01",label:"靈泉洗心",at:1}};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

describe("Terrace manual event differential",()=>{
 it("passes exact scope, retries the same receipt identity even after reload, and blocks a different uncertain interaction",async()=>{
   const store=new Map<string,string>();
   vi.stubGlobal("location",{origin:"https://farm.example"});
   vi.stubGlobal("sessionStorage",{getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>store.set(key,value)});
   const records:{id:string;body:Record<string,unknown>}[]=[];
   const fetchMock=vi.fn(async(url:string,options:RequestInit)=>{
      if(url.endsWith("/session"))return Response.json({userId:"u",sessionToken:"cookie-session",reauthenticateUrl:"https://farm.example/launch"});
      if(url.endsWith("/capabilities"))return Response.json({terrace:{eventLive:true,manualGrid:true}});
      expect(url.endsWith("/grid/event")).toBe(true);
      const body=JSON.parse(options.body as string),headers=options.headers as Record<string,string>;
      records.push({id:headers["x-request-id"],body});
      if(records.length===1)return Response.json({error:"FARM_TERRACE_EVENT_UNCONFIRMED"},{status:503});
      if(records.length===2)return Response.json({...receipt,event:{...receipt.event,sprite_code:"../../bad"}});
      return Response.json(records.length===4?{status:"none",remaining:0}:receipt);
   });
   vi.stubGlobal("fetch",fetchMock);
   const api=()=>createFarmV2Api({baseUrl:"https://farm.example/api/farm-backend/",launchToken:"browser-session"});
   const a=api();
   expect((await a.readHallCapabilities()).eventLive).toBe(true);
   await expect(a.terraceManualGrid.event!({...intent,requestId:"first"})).rejects.toThrow("FARM_TERRACE_EVENT_UNCONFIRMED");
   const b=api();
   expect(await b.terraceManualGrid.pendingEvent!()).toEqual(intent);
   await expect(b.terraceManualGrid.event!({...intent,ambient:"ambient-02",requestId:"second"})).rejects.toThrow("FARM_TERRACE_EVENT_PENDING");
   await expect(b.terraceManualGrid.event!({...intent,requestId:"third"})).rejects.toThrow("INVALID_TERRACE_EVENT_RECEIPT");
   expect(await b.terraceManualGrid.pendingEvent!()).toEqual(intent);
   expect(await b.terraceManualGrid.event!({...intent,requestId:"fourth"})).toEqual(receipt);
   expect(await b.terraceManualGrid.pendingEvent!()).toBeNull();
   for(const row of records)expect(row.body).toEqual({...intent,requestId:row.id});
   expect(new Set(records.map(row=>row.id)).size).toBe(1);
   expect(await b.terraceManualGrid.event!({...intent,ambient:"ambient-02",requestId:"new"})).toEqual({status:"none",remaining:0});
   expect(records[3].id).not.toBe(records[0].id);
 });
 it("accepts only exact authoritative receipt or definitive refusal; no invented Gonggong barrier",()=>{
   expect(parseTerraceEventOutcome(receipt)).toMatchObject({status:"ok",remaining:1,event:{code:"initial-01"}});
   expect(parseTerraceEventOutcome({status:"none",remaining:0})).toEqual({status:"none",remaining:0});
   expect(parseTerraceEventOutcome({status:"daily_limit"})).toEqual({status:"daily_limit"});
   expect(()=>parseTerraceEventOutcome({status:"none",remaining:3})).toThrow();
   expect(()=>parseTerraceEventOutcome({...receipt,event:{...receipt.event,tier:4}})).toThrow();
   expect(parseGonggongOutcome({status:"ok",damage:62,marks:3})).toEqual({status:"ok",damage:62,marks:3});
 });
 it("keeps all other advanced controls closed while showing confirmed event art only under the capability",async()=>{
   const snap={status:"ok",snapshot_kind:"native_basic",...scope,cleared_layers:0,buzhou_open:false,slots:Array.from({length:16},(_,slot)=>({slot,row:Math.floor(slot/4),col:slot%4,material:"soil",barrier:120,cleared:false})),layers:Array.from({length:12},(_,i)=>({layer:i+1,cleared:false,remaining:120})),quota:{stamp_remaining:2,assist_remaining:3,remaining:5},marks:4,breaks:0,harmony:0,seats:[{seat:1,role:"captain",active:true}]};
   const transport={read:vi.fn(async()=>snap),strike:vi.fn(),activate:vi.fn(),useDamage:vi.fn(),gonggong:vi.fn(),boards:vi.fn(),quests:vi.fn(),event:vi.fn(async()=>receipt),pendingEvent:vi.fn(async()=>null)} as TerraceTransport;
   const view=render(<FarmTerrace664 transport={transport} assetBase="/farm-v2/" manualOnly />);
   await waitFor(()=>expect(screen.getAllByRole("gridcell")).toHaveLength(16));
   expect(screen.queryByRole("button",{name:"飲用靈泉"})).toBeNull();
   view.rerender(<FarmTerrace664 transport={transport} assetBase="/farm-v2/" manualOnly eventEnabled/>);
   fireEvent.click(screen.getByRole("tab",{name:"天道事件"}));
   await waitFor(()=>expect((screen.getByRole("button",{name:"飲用靈泉"}) as HTMLButtonElement).disabled).toBe(false));
   expect(screen.queryByRole("button",{name:"共工神石"})).toBeNull();
   expect(screen.queryByRole("button",{name:"自動開荒"})).toBeNull();
   await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"飲用靈泉"}));});
   expect(transport.event).toHaveBeenCalledWith({requestId:expect.any(String),...intent});
   expect((await screen.findByRole("img",{name:"靈泉洗心"})).getAttribute("src")).toBe("/farm-v2/images/farm/terrace/events/initial-01.png");
   expect(screen.getByText("上次互動後剩餘 1 次")).toBeTruthy();
   expect(transport.strike).not.toHaveBeenCalled();
 });
});
