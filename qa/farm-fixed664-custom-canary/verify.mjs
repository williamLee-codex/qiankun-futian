import assert from "node:assert/strict";
import {request} from "node:https";
import {getVercelOidcToken} from "@vercel/oidc";

const e = process.env;
const gridPath = "/api/farm/v2/terrace/fixed-grid";
const core = "https://farm-v2-test-core-20261216-r4kvz0i8s-williamlee-codexs-projects.vercel.app";
const farm = "https://farm-v2-integration-release-c6f3778-gwim8ol3j.vercel.app";
const commit = "34ddaec87de7130d34c9f5de41cb651debf65fcf";
const actor = "27c600af-0d47-402f-bcb8-ad34679a2acc";
const deadline = Date.parse("2026-12-17T06:58:00Z");
let step = "guard";
const finiteError = response => /^[A-Z0-9_]{1,60}$/.test(response?.error ?? "") ? response.error : "NONE";
async function check(response, status, code) {
  if (typeof code !== "string") {
    step += ":" + response.status;
    assert.equal(response.status, status);
    return;
  }
  const parsed = await response.json().catch(() => null);
  const observed = finiteError(parsed);
  step += ":" + response.status + ":" + observed;
  assert.equal(response.status, status);
  assert.equal(observed, code);
  assert.deepEqual(Object.keys(parsed), ["error"]);
}
try {
  assert.equal(e.VERCEL_ENV, "preview");
  assert.equal(e.VERCEL_TARGET_ENV, "fixed664-qa");
  assert.equal(e.VERCEL_PROJECT_ID, "prj_yHLoOaazys2QKouxgRwWox4czYRy");
  assert.equal(e.VERCEL_GIT_COMMIT_REF, "xiaowei/farm-v2-oh-fixed664-native-read-canary-20261217");
  assert.match(farm, /^https:\/\/farm-v2-integration-release-c6f3778-[a-z0-9]+\.vercel\.app$/);
  assert.match(commit, /^[a-f0-9]{40}$/);
  assert(Date.now() + 90_000 < deadline);
  assert(e.FARM_V2_BRIDGE_SHARED_SECRET);
  const oidc = {"x-vercel-trusted-oidc-idp-token": await getVercelOidcToken()};
  const send = (url, init = {}) => fetch(url, {...init, headers: {...oidc, ...init.headers}, redirect:"error", cache:"no-store", signal:AbortSignal.timeout(20_000)});
  const callCore = (route, params) => send(core + "/api/replit/farm-v2/" + route, {method:"POST",headers:{"x-farm-v2-shared-secret": e.FARM_V2_BRIDGE_SHARED_SECRET,"content-type":"application/json"},body:JSON.stringify(params)});
  step = "ready"; await check(await send(farm + "/api/healthz/ready"), 200);
  step = "anonymous"; await check(await send(farm + gridPath), 401);
  step = "issue"; const issued = await callCore("preview-fixture",{}); await check(issued,200);
  const {launchToken} = await issued.json();
  step = "exchange"; const session = await callCore("session",{action:"exchange",launchToken}); await check(session,200);
  const native = await session.json();
  const token = native.sessionToken;
  try {
    assert.equal(native.userId, actor);
    const auth = {authorization:"Bearer " + token};
    step = "identity"; const identity = await callCore("identity",{launchToken:token}); await check(identity,200);
    assert.equal((await identity.json()).userId, actor);
    step = "state"; const state = await send(farm + "/api/farm/v2/state",{headers:auth}); await check(state,200);
    assert.equal((await state.json()).player.userId,actor);
    step = "grid_native"; const grid = await send(farm + gridPath,{headers:auth}); await check(grid,200);
    assert.match(grid.headers.get("cache-control") ?? "", /private.*no-store/);
    const body = await grid.json();
    step = "grid_shape";
    assert.equal(body.status,"ok");
    assert.match(body.teamId,/^[0-9a-f-]{36}$/i);
    assert.equal(body.layer,1);
    assert.equal(body.slots.length,16);
    assert.equal(body.layers.length,12);
    assert.deepEqual(body.layers.map(x=>x.layer),Array.from({length:12},(_,i)=>i+1));
    assert.equal(body.layers.reduce((sum,x)=>sum+x.remaining,0),142860);
    assert.equal(body.slots.reduce((sum,x)=>sum+x.barrier,0),body.layers[0].remaining);
    assert.equal(new Set(body.slots.map(x=>x.slot)).size,16);
    assert.equal(new Set(body.slots.map(x=>[x.row,x.col].join(":"))).size,16);
    assert.deepEqual(Object.keys(body.slots[0]).sort(),["barrier","cleared","col","material","row","slot"]);
    step = "grid_repeat"; const replay = await send(farm + gridPath,{headers:auth}); await check(replay,200);
    assert.deepEqual(await replay.json(),body);
    step = "query"; await check(await send(farm + gridPath + "?team=untrusted",{headers:auth}),400,"INVALID_FARM_TERRACE_GRID_REQUEST");
    step = "query_capture"; await check(await send(farm + gridPath + "?path=farm%2Fv2%2Fterrace%2Ffixed-grid",{headers:auth}),400,"INVALID_FARM_TERRACE_GRID_REQUEST");
    step = "get_body";
    const bodyResponse = await new Promise((resolve,reject) => {
      const req = request(farm + gridPath,{method:"GET",headers:{...oidc,...auth,"content-type":"application/json","content-length":"2"},signal:AbortSignal.timeout(20_000)},res=>{
        const chunks = [];
        res.on("data",chunk=>chunks.push(chunk));
        res.on("end",()=>resolve({status:res.statusCode,json:async()=>JSON.parse(Buffer.concat(chunks).toString("utf8"))}));
        res.on("error",reject);
      });
      req.on("error",reject).end("{}");
    });
    await check(bodyResponse,400,"INVALID_FARM_TERRACE_GRID_REQUEST");
    step = "write"; await check(await send(farm + gridPath,{method:"POST",headers:auth}),404);
  } finally {
    const revoked = await callCore("session",{action:"revoke",launchToken:token});
    if (revoked.status !== 200) {
      step += ":revoke_failed:" + revoked.status;
      throw new Error("REVOKE_FAILED");
    }
  }
  console.log("FIXED664_NATIVE_V1_PASS commit=" + commit + " state=200 grid=200 layer=1 cells=16 summaries=12 total_barrier=142860 repeat_equal=true custom_target_match=true anonymous=401 query=400 query_capture=400 GET_body=400 writes=404 machine_session_revoked=true");
} catch {
  console.error("FIXED664_NATIVE_V1_FAIL " + step);
  process.exitCode = 1;
}
