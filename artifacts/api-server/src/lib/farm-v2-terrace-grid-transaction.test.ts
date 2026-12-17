import {createHash} from "node:crypto";
import {expect,it,vi} from "vitest";
import {createFarmTerraceGridTransaction} from "./farm-v2-terrace-grid-transaction";
import {SEALED_TERRAIN_SHA256} from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Terrain";
import type {TerraceGridWriteCommand} from "../routes/farm-v2-terrace-grid-writes";

const command:TerraceGridWriteCommand={actorId:"d2000000-0000-4000-8000-000000000001",teamId:"d2000000-0000-4000-8000-000000000002",
 week:"2026-12-14",layer:12,requestId:"d2000000-0000-4000-8000-000000000003",operation:"tap",parameters:{auto:false,slot:119}};
const receipt={status:"ok",slot:119,kind:"mark",damage:120,barrier_left:0,cleared:true,marks:1,
 quota:{stamp_remaining:2,assist_remaining:0,remaining:2},event:null};
const signature="reviewed application function";
const env={VERCEL_ENV:"preview",FARM_V2_TERRACE_GRID_664_ENABLED:"1",FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED:"1",
 FARM_V2_TERRACE_GRID_WRITE_AUTHORITY_SHA256:createHash("sha256").update(signature).digest("hex")};
function fixture(payload:unknown=receipt,definition=signature,loseCommit=false){
 const query=vi.fn(async(sql:string,_params?:unknown[])=>{
  if(sql.includes("pg_get_functiondef"))return {rows:[{ready:true,definition}]};
  if(sql.includes("as receipt"))return {rows:[{receipt:payload}]};
  if(loseCommit&&sql==="COMMIT")throw Error("disconnected");
  return {rows:[]};
 });
 const release=vi.fn(),connect=vi.fn(async()=>({query,release}));
 return {query,release,connect};
}
it("does not connect unless writes are explicitly enabled and the authority is pinned",async()=>{
 const s=fixture();
 const run=createFarmTerraceGridTransaction(s.connect,()=>({...env,FARM_V2_TERRACE_GRID_WRITE_AUTHORITY_SHA256:"wrong"}));
 expect(await run(command)).toEqual({status:"unconfirmed"});
 expect(s.connect).not.toHaveBeenCalled();
 const other=fixture(receipt,"unreviewed");
 expect(await createFarmTerraceGridTransaction(other.connect,()=>env)(command)).toEqual({status:"unconfirmed"});
 expect(other.query.mock.calls.map(([sql])=>sql)).toEqual(["BEGIN ISOLATION LEVEL READ COMMITTED",
  expect.stringContaining("pg_get_functiondef"),"ROLLBACK"]);
});
it("validates the receipt before commit and binds the exact canonical grid and request",async()=>{
 const bad=fixture({...receipt,slot:118});
 expect(await createFarmTerraceGridTransaction(bad.connect,()=>env)(command)).toEqual({status:"unconfirmed"});
 expect(bad.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 const s=fixture();
 const run=createFarmTerraceGridTransaction(s.connect,()=>env);
 expect(await run(command)).toEqual(receipt);
 expect(s.query.mock.calls.find(([sql])=>sql.includes("as receipt"))?.[1]).toEqual([
  command.actorId,command.teamId,command.week,command.layer,command.requestId,"tap",JSON.stringify(command.parameters),SEALED_TERRAIN_SHA256]);
 expect(s.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
 expect(s.release).toHaveBeenCalledWith(false);
});
it("does not reconnect or repeat a native mutation when a commit acknowledgement is lost",async()=>{
 const s=fixture(receipt,signature,true);
 const run=createFarmTerraceGridTransaction(s.connect,()=>env);
 expect(await run(command)).toEqual({status:"unconfirmed"});
 expect(s.connect).toHaveBeenCalledTimes(1);
 expect(s.query.mock.calls.filter(([sql])=>sql.includes("as receipt"))).toHaveLength(1);
 expect(s.release).toHaveBeenCalledWith(true);
});

it("rolls back a business refusal and disallows impossible successful damage receipts",async()=>{
 const denied=fixture({status:"daily_limit"});
 expect(await createFarmTerraceGridTransaction(denied.connect,()=>env)(command)).toEqual({status:"daily_limit"});
 expect(denied.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 for(const payload of [
    {...receipt,damage:0},
    {...receipt,barrier_left:121,cleared:false},
    {...receipt,quota:{stamp_remaining:2,assist_remaining:0,remaining:3}},
 ]){
  const broken=fixture(payload);
  expect(await createFarmTerraceGridTransaction(broken.connect,()=>env)(command)).toEqual({status:"unconfirmed"});
  expect(broken.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 }
});

it("commits a valid native fruit queue but rolls back an internally mismatched layer",async()=>{
 const action:TerraceGridWriteCommand={...command,operation:"talisman",parameters:{id:"T08"}};
 const good=fixture({status:"ok",activation:"queued",layer:12});
 expect(await createFarmTerraceGridTransaction(good.connect,()=>env)(action)).toEqual({status:"ok"});
 expect(good.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
 const bad=fixture({status:"ok",activation:"queued",layer:11});
 expect(await createFarmTerraceGridTransaction(bad.connect,()=>env)(action)).toEqual({status:"unconfirmed"});
 expect(bad.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});
