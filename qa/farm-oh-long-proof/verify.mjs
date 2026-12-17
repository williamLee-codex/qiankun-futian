import assert from "node:assert/strict";import {createHmac} from "node:crypto";import {getVercelOidcToken} from "@vercel/oidc";
const env=process.env,F="https://farm-v2-integration-release-c6f3778-lfyv7r5ee.vercel.app",expires=Date.parse("2026-12-17T05:16:42.470Z");
let stage="guard";
try{
assert.equal(env.VERCEL_ENV,"preview");assert.equal(env.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");assert.equal(env.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-roster-proof-20261217");assert.equal(env.FARM_V2_ENTRY_ENABLED,"0");assert.equal(env.FARM_V2_ATOMIC_POT_ENABLED,"0");assert(!env.FARM_V2_PLATFORM_AUTOMATION_SECRET);assert(Date.now()<expires);
const oidc={"x-vercel-trusted-oidc-idp-token":await getVercelOidcToken()};const access="/api/oh/access",path="/api/farm/v2/friends";const headers={origin:F,"content-type":"application/json"};const get=(p,o={})=>fetch(F+p,{...o,signal:AbortSignal.timeout(22000),headers:{...oidc,...o.headers},redirect:"error"});
stage="ready";let ready=false;for(let i=0;i<30&&!ready;i++){ready=(await get("/api/healthz/ready").catch(()=>null))?.status===200;if(!ready)await new Promise(r=>setTimeout(r,4000));}assert(ready);
stage="anonymous";const anon=await get(path);assert.equal(anon.status,401);
stage="claim";const ticket=createHmac("sha256",env.FARM_V2_BRIDGE_SHARED_SECRET).update("farm-oh-neon-preview-20261217-v1:4:"+expires).digest("base64url");const r=await get(access,{method:"POST",headers,body:JSON.stringify({ticket})});stage+=":"+r.status;assert.equal(r.status,200);const cookie=r.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ");
try {
stage="actor";const s=await get("/api/farm/v2/session",{headers:{cookie}});assert.equal(s.status,200);assert.equal((await s.json()).userId,env.FARM_V2_TEST_ACTOR_ID);
stage="roster";const roster=await get(path,{headers:{cookie}});const body=await roster.json().catch(()=>null);stage+=":"+roster.status+":"+(/^[A-Z0-9_]{1,80}$/.test(body?.error??"")?body.error:"NONE");assert.equal(roster.status,200);assert(Array.isArray(body?.friends));assert.equal(body.friends.length,0);
}finally{
const logout=await get("/api/farm/v2/session",{method:"POST",headers:{...headers,cookie},body:JSON.stringify({action:"revoke"})});assert.equal(logout.status,200);
}
console.log("OH_ROSTER_PASS signed_in=200 actual_empty=true anon=401 same_actor=true logout=true");
}catch{console.error("OH_ROSTER_FAIL "+stage);process.exitCode=1;}