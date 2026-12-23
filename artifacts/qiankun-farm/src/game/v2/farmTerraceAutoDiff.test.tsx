// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {createFarmV2Api} from "./farmV2ApiClient";
import {FarmTerraceAutoHunt} from "./terrace664/FarmTerraceAutoHunt";
import {AUTO_TOGGLE,parseAutoReceipt,parseAutoState,type AutoHuntApi} from "./terrace664/terraceAutoHunt";

const scope={teamId:"493cf0da-ec31-4e32-b736-531430460113",week:"2026-12-21"};
const seatedAt="2026-12-21T00:00:00Z", transactionId="389972d2-91b4-4d7b-a4dc-42d64bcbd174";
const toggle={scope,seatedAt,expectedRevision:4,enabled:false};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("native auto hunt differential",()=>{
 it("keeps a purchase ID across failure/reload and rejects malformed receipts and another intent",async()=>{
  const journal=new Map<string,string>(),records:{id:string;body:Record<string,unknown>}[]=[];
  vi.stubGlobal("location",{origin:"https://farm.example"});
  vi.stubGlobal("sessionStorage",{getItem:(k:string)=>journal.get(k)??null,setItem:(k:string,v:string)=>journal.set(k,v)});
  vi.stubGlobal("fetch",vi.fn(async(url:string,opts:RequestInit)=>{
   if(url.endsWith("/session"))return Response.json({userId:"u",sessionToken:"cookie-session",reauthenticateUrl:"https://farm.example/launch"});
   if(url.endsWith("/capabilities"))return Response.json({terrace:{manualGrid:true,eventLive:true}});
   const id=(opts.headers as Record<string,string>)["x-request-id"],body=JSON.parse(opts.body as string);records.push({id,body});
   return records.length===1?Response.json({error:"UNCONFIRMED"},{status:503}):records.length===2?Response.json({status:"purchased",requestId:id,transactionId:"bad"}):Response.json({status:"already_owned",requestId:id,transactionId});
  }));
  const make=()=>createFarmV2Api({baseUrl:"https://farm.example/api/farm-backend/",launchToken:"browser-session"});
  const a=make();expect((await a.readHallCapabilities()).autoHuntLive).toBe(false);
  await expect(a.terraceAutoHunt.purchase()).rejects.toThrow("UNCONFIRMED");
  const b=make();expect(await b.terraceAutoHunt.pending()).toEqual({path:"farm/v2/terrace/auto-hunt/purchase"});
  await expect(b.terraceAutoHunt.toggle(toggle)).rejects.toThrow("FARM_AUTO_PENDING");
  await expect(b.terraceAutoHunt.purchase()).rejects.toThrow("INVALID_AUTO_RECEIPT");
  await expect(b.terraceAutoHunt.purchase()).resolves.toMatchObject({status:"already_owned"});
  expect(await b.terraceAutoHunt.pending()).toBeNull();
  for(const r of records)expect(r.body).toEqual({requestId:r.id});
  expect(new Set(records.map(r=>r.id)).size).toBe(1);
 });
 it("validates status scope and exact receipt revision",()=>{
  const state={status:"ok",scope,seatedAt,revision:4,owned:false,enabled:true,canEnable:false,purchaseAvailable:false};
  expect(parseAutoState(state,scope).enabled).toBe(true);
  expect(()=>parseAutoState({...state,scope:{...scope,week:"2026-12-28"}},scope)).toThrow();
  expect(()=>parseAutoReceipt({status:"ok",requestId:"x",enabled:false,revision:999},AUTO_TOGGLE,"x",toggle)).toThrow();
  expect(parseAutoReceipt({status:"ok",requestId:"x",enabled:false,revision:5},AUTO_TOGGLE,"x",toggle)).toEqual({status:"ok"});
 });
 it("allows a genuine stop even when entitlement unavailable, without live tap or purchase",async()=>{
  const api={status:vi.fn(async()=>({scope,seatedAt,revision:4,owned:false,enabled:true,canEnable:false,purchaseAvailable:false})),pending:vi.fn(async()=>null),purchase:vi.fn(),toggle:vi.fn(async()=>({status:"ok"}))} satisfies AutoHuntApi;
  render(<FarmTerraceAutoHunt api={api} scope={scope}/>);
  fireEvent.click(await screen.findByRole("button",{name:"停用自動開荒"}));
  await waitFor(()=>expect(api.toggle).toHaveBeenCalledWith(toggle));
  expect(api.purchase).not.toHaveBeenCalled();
 });
});
