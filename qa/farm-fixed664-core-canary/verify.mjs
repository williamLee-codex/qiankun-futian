import assert from "node:assert/strict";import {createHmac} from "node:crypto";import {getVercelOidcToken} from "@vercel/oidc";
const e=process.env,F="https://farm-v2-integration-release-c6f3778-gueaae6f6.vercel.app",D=Date.parse("2026-12-17T05:45:18.354Z"),a="27c600af-0d47-402f-bcb8-ad34679a2acc";let stage="guard";
try{
assert.equal(e.VERCEL_ENV,"preview");assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-fixed664-farm-canary-20261217");assert.equal(e.FARM_V2_ENTRY_ENABLED,"0");assert(Date.now()<D);assert.notEqual(a,e.FARM_V2_TEST_ACTOR_ID);
const oidc=await getVercelOidcToken(),h={origin:F,"content-type":"application/json","x-vercel-trusted-oidc-idp-token":oidc};const call=(p,init={})=>fetch(F+p,{...init,headers:{...h,...init.headers},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(18000)});
stage="ready";let ready=false;for(let j=0;j<28&&!ready;j++){ready=(await call("/api/healthz/ready").catch(()=>null))?.status===200;if(!ready)await new Promise(r=>setTimeout(r,3000));}assert(ready);
const state="/api/farm/v2/state",sess="/api/farm/v2/session";stage="anon";assert.equal((await call(state)).status,401);
stage="claim";const ticket=createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update("farm-oh-fixed664-preview-20261217-v2:"+D).digest("base64url");const r=await call("/api/oh/access",{method:"POST",body:JSON.stringify({ticket})});stage+=":"+r.status;assert.equal(r.status,200);const cs=r.headers.getSetCookie();assert(cs.length===2&&cs.every(v=>v.includes("__Host-farm-oh-fixed664")&&v.includes("HttpOnly")));let cookie=cs.map(v=>v.split(";")[0]).join("; ");
try{
 stage="canonical-state";const g=await call(state,{headers:{cookie}});stage+=":"+g.status;assert.equal(g.status,200);const body=await g.json();assert.equal(body.player.userId,a);assert.deepEqual(body.lands.map(z=>z.landId),[1,2,3,4,5,6]);
 stage="renew";const old=cookie.split("; ").find(v=>v.startsWith("__Host-farm-oh-fixed664=")).split("=")[1];
 const rv=await fetch("https://farm-v2-test-core-20261216-proo7yu0h-williamlee-codexs-projects.vercel.app/api/replit/farm-v2/session",{method:"POST",headers:{"content-type":"application/json","x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET,"x-vercel-trusted-oidc-idp-token":oidc},body:JSON.stringify({action:"revoke",launchToken:old}),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(18000)});
 assert.equal(rv.status,200);const renewal=await call(sess,{headers:{cookie}});assert.equal(renewal.status,200);assert.equal((await renewal.json()).userId,a);
 const c2=renewal.headers.getSetCookie()[0].split(";")[0];assert.notEqual(c2.split("=")[1],old);cookie=[c2,...cookie.split("; ").filter(v=>!v.startsWith("__Host-farm-oh-fixed664="))].join("; ");
 stage="closed";const c=await call("/api/farm/v2/terrace/fixed-grid",{headers:{cookie}});assert.equal(c.status,404);assert.equal((await c.json()).error,"FIXED664_PREVIEW_READ_NOT_MOUNTED");
 const m=await call("/api/farm/v2/quick-actions",{method:"POST",headers:{cookie},body:JSON.stringify({action:"sow"})});assert.equal(m.status,404);
}finally{assert.equal((await call(sess,{method:"POST",headers:{cookie},body:JSON.stringify({action:"revoke"})})).status,200);}
console.log("FIXED664_FARM_CLOSED_PASS canonical_actor_state=200 six_fields=true anon=401 terrace_unmounted=404 writes_disabled=true renew_same_actor=true revoked=true");
}catch{console.error("FIXED664_FARM_CLOSED_FAIL "+stage);process.exitCode=1;}