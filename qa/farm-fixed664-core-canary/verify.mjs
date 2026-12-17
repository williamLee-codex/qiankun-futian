import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {getVercelOidcToken} from "@vercel/oidc";
const e=process.env, D=Date.parse("2026-12-17T05:45:18.354Z"), C="https://farm-v2-test-core-20261216-9bo8mb3gl-williamlee-codexs-projects.vercel.app", actor="27c600af-0d47-402f-bcb8-ad34679a2acc";let stage="guard";
try{
assert.equal(e.VERCEL_ENV,"preview");assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-fixed664-core-canary-20261217");assert.equal(e.FARM_V2_ENTRY_ENABLED,"0");assert.notEqual(actor,e.FARM_V2_TEST_ACTOR_ID);assert(Date.now()<D&&D-Date.now()<=110*60000);assert(/^[a-f0-9]{64}$/.test(e.FARM_V2_BRIDGE_SHARED_SECRET??""));
const oidc=await getVercelOidcToken(), h={"x-vercel-trusted-oidc-idp-token":oidc,"x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET,"content-type":"application/json"};const call=async(p,b)=>fetch(C+"/api/replit/farm-v2/"+p,{method:"POST",headers:h,body:JSON.stringify(b),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(16000)});
stage="core-ready";let ok=false;for(let i=0;i<18&&!ok;i++){const r=await fetch(C+"/",{headers:{"x-vercel-trusted-oidc-idp-token":oidc},redirect:"error"}).catch(()=>null);ok=r?.status===200;if(!ok)await new Promise(r=>setTimeout(r,2500));}assert(ok);
const t=createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update("farm-oh-fixed664-preview-20261217-v1:4:"+D).digest("base64url");let grant,sess;
try{
 stage="claim";const r=await call("oh-ticket",{ticket:t});stage+=":"+r.status;assert.equal(r.status,200);const a=await r.json();assert.equal(a.userId,actor);grant=a.grant;sess=a.sessionToken;
 stage="identity";const i=await call("identity",{launchToken:sess});assert.equal(i.status,200);assert.equal((await i.json()).userId,actor);
 stage="unbound";const x=await call("identity",{launchToken:"fvs1."+"z".repeat(43)});assert.equal(x.status,401);
 stage="rotate";const q=await call("session",{action:"revoke",launchToken:sess});assert.equal(q.status,200);sess=undefined;
 const n=await call("oh-ticket",{ticket:grant,action:"renew"});stage+=":"+n.status;assert.equal(n.status,200);const b=await n.json();assert.equal(b.userId,actor);sess=b.sessionToken;
}finally{
 if(grant){const r=await call("oh-ticket",{ticket:grant,action:"revoke"});assert.equal(r.status,200);}
 if(sess){const r=await call("session",{action:"revoke",launchToken:sess});assert.equal(r.status,200);}
}
console.log("FIXED664_CORE_PASS isolated_actor initial=200 renew=200 foreign_unbound=401 revoked=true no_farm_state_touched");
}catch{console.error("FIXED664_CORE_FAIL "+stage);process.exitCode=1;}