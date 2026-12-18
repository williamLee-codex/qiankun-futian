import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source=readFileSync(new URL("./farm-v2.ts",import.meta.url),"utf8");
const route=source.match(/"\/farm\/v2\/workshop",\s*authorizedRoute\(async \(req, res\) => \{([\s\S]*?)\s+const missionId/);
assert.ok(route,"plant branch must be inside existing protected workshop callback");
const make = new Function("process","commitMountainWorkshop","return async (req,res)=>{"+route[1]+";return 'ordinary-workshop'}");
for(const [kind,enabled,replied,expected,calls] of [
 ["plantMountain",undefined,null,[503,{error:"FARM_MOUNTAIN_PLANT_CLOSED"}],0],
 ["plantMountain","1",null,[503,{error:"FARM_MOUNTAIN_UNCONFIRMED"}],1],
 ["plantMountain","1",{status:"committed"},[200,{status:"committed"}],1],
 ["feedPet","1",null,undefined,0],
]) test(JSON.stringify([kind,enabled,replied]),async()=>{
 const cmd={kind,species:2};let n=0,status=200,body;
 const fn=make({env:{FARM_V2_MOUNTAIN_CANONICAL_WORKSHOP_ENABLED:enabled}},async(...args)=>{
  n++;assert.deepEqual(args,["actor","key",cmd]);return replied;
 });
 const result=await fn({body:cmd,header:key=>{assert.equal(key,"x-request-id");return "key";}},{
  locals:{authenticatedUserId:"actor"},setHeader(k,v){assert.equal(k,"Cache-Control");assert.equal(v,"private, no-store");},
  status(code){status=code;return this;},json(v){body=v;}
 });
 assert.equal(n,calls);
 if(expected)assert.deepEqual([status,body],expected);else assert.equal(result,"ordinary-workshop");
});
