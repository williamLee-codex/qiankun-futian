import {test,afterEach} from "node:test";
import assert from "node:assert/strict";
import {createFarmV2Api} from "./farmV2ApiClient.ts";

const fetch0=globalThis.fetch;
afterEach(()=>{globalThis.fetch=fetch0;delete globalThis.location;delete globalThis.sessionStorage;});
const base="https://farm.example/api/farm-backend/";
function fixture() {
  globalThis.location={origin:"https://farm.example"};
  const data=new Map();
  globalThis.sessionStorage={getItem:key=>data.get(key)??null,setItem:(key,val)=>data.set(key,val),removeItem:key=>data.delete(key)};
  const api=()=>createFarmV2Api({baseUrl:base,launchToken:"browser-session"});
  const ids=[];
  let userId="actor-a", charged=0, cap=false;
  globalThis.fetch=async (url,options)=>{
    if(url.endsWith("/session"))return Response.json({userId,sessionToken:"cookie-session",reauthenticateUrl:"https://farm.example/launch"});
    if(url.endsWith("/capabilities"))return Response.json({terrace:{teamCreate:cap,grid664Writes:true}});
    assert.ok(url.endsWith("/terrace/team/create"));
    ids.push(options.headers["x-request-id"]);
    assert.deepEqual(JSON.parse(options.body),{name:"隊伍",badge:1});
    return Response.json({status:"created",charged,teamId:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",week:"2026-12-21"});
  };
  return {api,ids,enable:()=>{cap=true;},confirm:()=>{charged=88;},newActor:()=>{userId="actor-b";}};
}
test("ordinary create: ambiguous 0 charge survives fresh client, refuses changed name, then accepts same 88 coin receipt",async()=>{
  const f=fixture();
  assert.equal((await f.api().readHallCapabilities()).teamCreate,false);
  f.enable();
  assert.equal((await f.api().readHallCapabilities()).teamCreate,true);
  assert.equal((await f.api().terraceTeamCreate.create("隊伍",1)).ok,false);
  assert.equal((await f.api().terraceTeamCreate.pending()).name,"隊伍");
  await assert.rejects(f.api().terraceTeamCreate.create("另一隊",1),/PENDING_INTENT/);
  f.confirm();
  assert.equal((await f.api().terraceTeamCreate.create("隊伍",1)).ok,true);
  assert.equal(f.ids.length,2);
  assert.equal(f.ids[0],f.ids[1]);
  assert.equal(await f.api().terraceTeamCreate.pending(),null);
});
test("ordinary create: absent storage stops before POST and new authenticated actor never sees prior intent",async()=>{
  const f=fixture();
  await f.api().terraceTeamCreate.create("隊伍",1);
  f.newActor();
  assert.equal(await f.api().terraceTeamCreate.pending(),null);
  globalThis.sessionStorage.setItem=()=>{throw Error("disabled");};
  await assert.rejects(f.api().terraceTeamCreate.create("隊伍",1),/disabled/);
  assert.equal(f.ids.length,1);
});
