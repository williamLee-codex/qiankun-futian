import {randomUUID} from "node:crypto";
import {createHandler as launch} from "./api/apps/qiankun-futian/launch.mjs";
import {createHandler as session} from "./api/replit/farm-v2/session.mjs";
import {makePaidHandler} from "./lib/paid-authority.mjs";
const origin="https://jfedyxmfnhghwvszsycg.supabase.co";
const e=process.env, actor=e.FARM_V2_TEST_ACTOR_ID, email="farm-v2-e2e-20261216@example.test";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const bridge=e.FARM_V2_BRIDGE_SHARED_SECRET, key=e.SUPABASE_SERVICE_ROLE_KEY, pub=e.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY;
const op=randomUUID(), reqId="qa-"+randomUUID();
const runtime={...e,VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",FARM_V2_ENTRY_ENABLED:"1"};
const headers={"x-farm-v2-shared-secret":bridge};
let stage="guard", errStage, access, opaque, beginSucceeded=false, settled=false, revoked=false;
const check=c=>{if(!c)throw Error("test_condition");};
async function upstream(path,body,admin=false,bearer) {
 const k=admin?key:pub;
 const h={apikey:k,"content-type":"application/json"};
 if(admin&&!k.startsWith("sb_secret_"))h.authorization="Bearer "+k;
 if(bearer)h.authorization="Bearer "+bearer;
 return fetch(origin+"/auth/v1/"+path,{method:"POST",body:JSON.stringify(body),headers:h,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6500)});
}
async function invoke(handler,body,items=headers){
 let answer;
 await handler({method:"POST",headers:items,body},{
  setHeader(){},status(status){return {json(body){answer={status,body};}}}
 });
 return answer;
}
const authorization=makePaidHandler("authorization",runtime);
const permit=phase=>({phase,launchToken:opaque,operationId:op,requestId:reqId,action:"HARVEST:1"});
try {
 check(e.VERCEL_ENV==="preview"&&e.VERCEL_GIT_COMMIT_REF==="xiaowei/farm-v2-core-paid-authority-20261216"&&
   (!e.VERCEL_PROJECT_ID||e.VERCEL_PROJECT_ID===runtime.VERCEL_PROJECT_ID)&&e.FARM_V2_ENTRY_ENABLED==="0"&&
   [origin,origin+"/"].includes(e.SUPABASE_URL)&&uuid.test(actor??"")&&key&&key!==pub&&/^sb_publishable_/.test(pub??""));
 stage="generate_without_email";
 const grant=await upstream("admin/generate_link",{type:"magiclink",email},true);
 check(grant.ok);
 const generated=await grant.json();
 check(generated.id===actor&&generated.email===email&&generated.app_metadata?.farm_preview_fixture==="qiankun-farm-v2-preview-e2e"&&
  typeof generated.hashed_token==="string"&&/^[a-f0-9]{64}$/i.test(generated.hashed_token)&&
  ["magiclink","email"].includes(generated.verification_type));
 stage="go_true_login";
 const verified=await upstream("verify",{token_hash:generated.hashed_token,type:generated.verification_type});
 check(verified.ok);
 const login=await verified.json();
 access=login.access_token;
 check(typeof access==="string"&&login.user?.id===actor);
 stage="launch";
 const l=await invoke(launch(runtime),{},{...headers,authorization:"Bearer "+access});
 check(l.status===200&&typeof l.body?.launchToken==="string");
 stage="exchange";
 const s=await invoke(session(runtime),{action:"exchange",launchToken:l.body.launchToken});
 check(s.status===200&&s.body?.userId===actor&&/^fvs1\./.test(s.body.sessionToken));
 opaque=s.body.sessionToken;
 stage="qualification";
 const q=await invoke(makePaidHandler("paid-value",runtime),{launchToken:opaque});
 check(q.status===200&&q.body?.effectivePaidCrystals===0);
 stage="begin";
 const b=await invoke(authorization,permit("begin"));
 beginSucceeded=b.status===200;
 check(beginSucceeded&&b.body?.operationId===op&&b.body?.effectivePaidCrystals===0);
 stage="replay";
 const r=await invoke(authorization,permit("begin"));
 check(r.status===200&&r.body?.operationId===op&&r.body?.effectivePaidCrystals===0);
 stage="end";
 const end=await invoke(authorization,permit("end"));
 settled=end.status===200&&end.body?.settled===true;
 check(settled);
 stage="closed_cannot_begin";
 const denied=await invoke(authorization,permit("begin"));
 check(denied.status===503);
} catch {errStage=stage;}
finally{
 if(opaque){
  try {
   if(beginSucceeded&&!settled){ const r=await invoke(authorization,permit("end")); settled=r.status===200&&r.body?.settled===true; }
   const kill=await invoke(session(runtime),{action:"revoke",launchToken:opaque});
   check(kill.status===200&&kill.body?.revoked===true);
   const invalid=await invoke(makePaidHandler("paid-value",runtime),{launchToken:opaque});
   revoked=invalid.status===401;
  } catch {errStage??="cleanup";}
 }
 if(access){try{check((await upstream("logout?scope=global",{},false,access)).ok);}catch{errStage??="logout";}}
}
const pass=!errStage&&settled&&revoked;
console.log("FARM_E2E_ACTOR_AUTHORITY "+(pass?"PASS":"FAIL")+" stage="+(errStage??"complete")+" settled="+settled+" revoked="+revoked);
if(!pass)process.exitCode=1;
