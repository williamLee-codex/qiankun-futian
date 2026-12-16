import {test} from "node:test";
import assert from "node:assert/strict";
import {fixtureRuntime} from "../lib/preview-fixture-gate.mjs";
const secret="a".repeat(64);
const now=Date.parse("2026-12-16T08:00:00Z");
const env={VERCEL_ENV:"preview",VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",VERCEL_GIT_COMMIT_REF:"xiaowei/farm-v2-core-paid-authority-20261216",FARM_V2_ENTRY_ENABLED:"0",SUPABASE_URL:"https://jfedyxmfnhghwvszsycg.supabase.co",FARM_V2_TEST_ACTOR_ID:"aaaaaaaa-3333-4444-5555-123456789012",FARM_V2_QA_UNTIL:"2026-12-16T08:20:00Z",FARM_V2_BRIDGE_SHARED_SECRET:secret};
const req={method:"POST",headers:{"x-farm-v2-shared-secret":secret}};
test("scoped, expiring QA runtime does not alter entry globally",()=>{assert.equal(fixtureRuntime(req,env,now)?.FARM_V2_ENTRY_ENABLED,"1");assert.equal(env.FARM_V2_ENTRY_ENABLED,"0");});
test("target, expiry, identity and bridge combinations fail closed",()=>{
 for(const patch of [{VERCEL_ENV:"production"},{VERCEL_PROJECT_ID:"another"},{VERCEL_GIT_COMMIT_REF:"other"},{FARM_V2_QA_UNTIL:"2026-12-16T07:59:59Z"},{FARM_V2_QA_UNTIL:"2026-12-16T08:30:01Z"},{FARM_V2_TEST_ACTOR_ID:""},{SUPABASE_URL:"https://example.test"}])
  assert.equal(fixtureRuntime(req,{...env,...patch},now),null);
 for(const r of [{...req,method:"GET"},{...req,headers:{}},{...req,headers:{"x-farm-v2-shared-secret":"b".repeat(64)}},{...req,headers:{...req.headers,"x-replit-shared-secret":secret}}])
  assert.equal(fixtureRuntime(r,env,now),null);
});
