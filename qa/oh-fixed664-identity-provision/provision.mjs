import {randomBytes} from "node:crypto";
import assert from "node:assert/strict";
const e=process.env,o="https://jfedyxmfnhghwvszsycg.supabase.co";let stage="guard";
try{
assert.equal(e.VERCEL_ENV,"preview");assert.equal(e.VERCEL_PROJECT_ID,"prj_0hL06cdlv0cUn60xaEjjWDinuEw0");assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-fixed664-auth-provision-20261217");
assert.equal(e.FARM_V2_ENTRY_ENABLED,"0");assert([o,o+"/"].includes(e.SUPABASE_URL));assert(Date.now()<Date.parse("2026-12-17T04:20:24.566Z"));
const key=e.SUPABASE_SERVICE_ROLE_KEY;assert(typeof key==="string"&&key.length>32);
const h={apikey:key,"content-type":"application/json","cache-control":"no-store"};if(!key.startsWith("sb_secret_"))h.authorization="Bearer "+key;
const lane="oh-fixed664-acceptance-20261217";stage="create";
const result=await fetch(o+"/auth/v1/admin/users",{method:"POST",headers:h,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),body:JSON.stringify({email:"farm-preview-fixed664-"+randomBytes(12).toString("hex")+"@example.invalid",password:randomBytes(36).toString("base64url")+"aA1!",email_confirm:true,app_metadata:{farm_preview_audience:lane,synthetic_preview:true}})});
stage+=":"+result.status;assert(result.ok);const user=await result.json();assert(/^[a-f0-9-]{36}$/.test(user.id));assert.equal(user.app_metadata.farm_preview_audience,lane);assert(user.email_confirmed_at);assert.notEqual(user.id,e.FARM_V2_TEST_ACTOR_ID);assert.equal(user.role,"authenticated");
console.log("OH_FIXED664_AUTH_PROVISIONED "+user.id+" audience=isolated confirmed=true role=authenticated");
}catch{console.error("OH_FIXED664_AUTH_FAILED "+stage);process.exitCode=1;}