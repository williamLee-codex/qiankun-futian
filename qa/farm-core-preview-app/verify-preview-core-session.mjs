// One synthetic account; no mail, no credentials or user IDs in logs.
import { randomBytes } from "node:crypto";
import { createHandler as launch } from "./api/apps/qiankun-futian/launch.mjs";
import { createHandler as session } from "./api/replit/farm-v2/session.mjs";
import { createHandler as identity } from "./api/replit/farm-v2/identity.mjs";
const origin = "https://jfedyxmfnhghwvszsycg.supabase.co";
const ref = "xiaowei/farm-v2-core-credential-proof-20261216";
const e = process.env;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let actor, access, stage = "guard", errorStage, cleanup = "not_needed";
const admin = e.SUPABASE_SERVICE_ROLE_KEY;
const publishable = e.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY;
async function req(path, { method = "GET", adminCall = false, bearer, data } = {}) {
  const key = adminCall ? admin : publishable;
  const headers = { apikey: key, accept: "application/json" };
  if (adminCall && !key.startsWith("sb_secret_")) headers.authorization = "Bearer " + key;
  if (bearer) headers.authorization = "Bearer " + bearer;
  if (data) headers["content-type"] = "application/json";
  return fetch(origin + "/auth/v1/" + path, {
    method, headers, body: data ? JSON.stringify(data) : undefined,
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6500)
  });
}
const check = ok => { if (!ok) throw Error("assert"); };
const email = "farm-core-flow-12b0e9765b@example.test";
const tag = "farm-core-flow-12b0e9765b";
async function invoke(factory, env, body, headers) {
  const result = { status: 0, body: null };
  const res = { setHeader() {}, status(code) { result.status = code; return this; }, json(data) { result.body = data; return this; } };
  await factory(env)({method:"POST",headers,body},res);
  return result;
}
try {
  check(e.VERCEL_ENV==="preview" && e.VERCEL_GIT_COMMIT_REF===ref && e.FARM_V2_ENTRY_ENABLED==="0" &&
    [origin,origin+"/"].includes(e.SUPABASE_URL) && admin && admin!==publishable &&
    /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable??"") &&
    [e.FARM_V2_BRIDGE_SHARED_SECRET,e.LAUNCH_TOKEN_SECRET].every(v=>/^[a-f0-9]{64}$/.test(v??"")));
  const password = randomBytes(32).toString("base64url")+"Aa7!";
  stage="create";
  const created=await req("admin/users",{method:"POST",adminCall:true,data:{email,password,email_confirm:true,app_metadata:{farm_preview_fixture:tag}}});
  check(created.ok);
  const user=await created.json();
  check(uuid.test(user.id??"") && user.email===email);
  actor=user.id;
  stage="core_fixture";
  const headers={apikey:admin,"content-type":"application/json"};
  if(!admin.startsWith("sb_secret_")) headers.authorization="Bearer "+admin;
  const bind=await fetch(origin+"/rest/v1/rpc/farm_v2_qa_bind_single_actor_12b0e9765b",{method:"POST",headers,body:"{}",redirect:"error",signal:AbortSignal.timeout(6000)});
  check(bind.ok && await bind.json()===true);
  stage="provider_login";
  const login=await req("token?grant_type=password",{method:"POST",data:{email,password}});
  check(login.ok);
  const auth=await login.json();
  access=auth.access_token;
  check(auth.user?.id===actor && typeof access==="string");
  // In-process only. The deployed entry remains disabled.
  const env={...e,VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",FARM_V2_ENTRY_ENABLED:"1",FARM_V2_TEST_ACTOR_ID:actor};
  const h={"x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET};
  const a={...h,authorization:"Bearer "+access};
  stage="wrong_actor";
  check((await invoke(launch,{...env,FARM_V2_TEST_ACTOR_ID:"10000000-0000-4000-8000-000000000001"},{},a)).status===403);
  stage="no_bridge";
  check((await invoke(launch,env,{}, {authorization:a.authorization})).status===401);
  stage="launch";
  const launched=await invoke(launch,env,{},a);
  check(launched.status===200 && launched.body?.appId==="qiankun-futian" && typeof launched.body?.launchToken==="string");
  stage="exchange";
  const ex={action:"exchange",launchToken:launched.body.launchToken};
  const one=await invoke(session,env,ex,h);
  check(one.status===200 && one.body?.userId===actor && /^fvs1\.[A-Za-z0-9_-]{43}$/.test(one.body.sessionToken));
  stage="same_session_retry";
  const two=await invoke(session,env,ex,h);
  check(two.status===200 && two.body?.sessionToken===one.body.sessionToken);
  stage="identity";
  const opaque=one.body.sessionToken;
  const mine=await invoke(identity,env,{farmV2:true,launchToken:opaque},h);
  check(mine.status===200 && mine.body?.userId===actor && mine.body?.appId==="qiankun-futian");
  stage="logout";
  const revoke=await invoke(session,env,{action:"revoke",launchToken:opaque},h);
  check(revoke.status===200 && revoke.body?.revoked===true);
  stage="revoked";
  const denied=await invoke(identity,env,{farmV2:true,launchToken:opaque},h);
  const replay=await invoke(session,env,ex,h);
  check(denied.status===401 && replay.status===401);
} catch { errorStage=stage; }
finally {
  if(actor){
    try {
      if(access) await req("logout?scope=global",{method:"POST",bearer:access});
      check((await req("admin/users/"+actor,{adminCall:true,method:"DELETE"})).ok);
      check((await req("admin/users/"+actor,{adminCall:true})).status===404);
      cleanup="verified";
    } catch { cleanup="failed"; }
  }
}
const ok=!errorStage && cleanup==="verified";
console.log("FARM_CORE_SESSION_FLOW "+(ok?"PASS":"FAIL")+" stage="+(errorStage??"complete")+" cleanup="+cleanup);
if(!ok) process.exitCode=1;
