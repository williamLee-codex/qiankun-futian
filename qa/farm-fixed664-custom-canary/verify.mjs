import assert from "node:assert/strict";
import {createHmac,createPublicKey,publicEncrypt,constants} from "node:crypto";
import {getVercelOidcToken} from "@vercel/oidc";

const e=process.env, actor="27c600af-0d47-402f-bcb8-ad34679a2acc";
const farm="https://farm-v2-integration-release-c6f3778-gwim8ol3j.vercel.app";
const route="/api/oh/access", session="/api/farm/v2/session", state="/api/farm/v2/state", grid="/api/farm/v2/terrace/fixed-grid";
const farmStop=Date.parse("2026-12-17T06:58:00Z"), coreStop=Date.parse("2026-12-17T06:58:32.324Z");
const label="farm-oh-fixed664-preview-20261217-v3", proofName="__Host-farm-oh-fixed664", resumeName=proofName+"-resume";
const sealPub="MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuaM8ADC/F69YRjhD6p2/UBxjuqo1fHXTiDCisILr7vIAKUBWiKZVGJRjfEtxbLkcUMEDRg6ci6ap1RLG5m5InKV7D5iSHtG2XJHuFJJxV0o9fcj9jaB46s1f+bxfHKKS3+lcjDQ0mmJ1rBHd8ysphsuThTMG414i1vN9AqTCm0uBi+vRUCuia7x7awzahJSAIJ8hfPTDtEm+xoLYOBGl6GO5ij5kJyqEG4Ae9c/D7TfpWVleajV1QylFRX9GIQrlBRkTAoCpQT7yNCH2EBmP8BX2vYyUW1iWzCgN15nXY8kVR3u/zJOaZaiXGSLJEym79asOS6QajA9Rlf8PhVy4xwIDAQAB";
const jar=new Map();
let step="guard", hasGrant=false, ttl=0;
try {
  assert.equal(e.VERCEL_ENV,"preview"); assert.equal(e.VERCEL_TARGET_ENV,"fixed664-qa");
  assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");
  assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-fixed664-browser-handoff-20261217");
  assert(Date.now()+3_690_000<farmStop);
  assert(e.FARM_V2_BRIDGE_SHARED_SECRET);
  const oidc={"x-vercel-trusted-oidc-idp-token":await getVercelOidcToken()};
  const authHeaders={"sec-fetch-site":"same-origin",origin:farm};
  const request=(path,{method="GET",body,cookies=jar}={})=>fetch(farm+path,{
    method,headers:{...oidc,...authHeaders,...(cookies.size?{cookie:[...cookies].map(([k,v])=>k+"="+v).join("; ")}:{}),
      ...(body?{"content-type":"application/json"}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000),
  });
  const capture=(response,{minTTL=0}={})=>{
    for(const h of response.headers.getSetCookie()) {
      const [pair,...attrs]=h.split(/;\s*/);
      const i=pair.indexOf("="), name=pair.slice(0,i), value=pair.slice(i+1);
      if(![proofName,resumeName].includes(name))continue;
      if(value) {
        assert(attrs.includes("Path=/")&&attrs.includes("Secure")&&attrs.includes("HttpOnly")&&attrs.includes("SameSite=Strict"));
        const seconds=Number(attrs.find(x=>x.startsWith("Max-Age="))?.slice(8));
        assert(Number.isInteger(seconds)&&seconds>=minTTL);
        ttl=ttl?Math.min(ttl,seconds):seconds;
        jar.set(name,value);
      } else jar.delete(name);
    }
  };
  const checked=async(path,status,opts={})=>{
    const response=await request(path,opts);step+=":"+response.status;
    if (response.status!==status) {
      const error=(await response.clone().json().catch(()=>null))?.error;
      if(/^[A-Z0-9_]{1,60}$/.test(error??""))step+=":"+error;
    }
    assert.equal(response.status,status);return response;
  };
  const hmac=s=>createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update(s).digest("base64url");
  const proof=hmac(label+":"+coreStop);
  step="resume_rpc_preflight"; await checked(session,401,{cookies:new Map([[resumeName,"A".repeat(43)]])});
  step="entry_html"; const page=await checked(route,200);
  assert.match(page.headers.get("content-type")??"",/^text\/html/);
  assert.equal(page.headers.get("referrer-policy"),"no-referrer");
  step="cookie_claim";
  const claim=await checked(route,200,{method:"POST",body:{ticket:proof}});
  capture(claim);
  hasGrant=jar.has(resumeName);
  try {
    assert.deepEqual(await claim.json(),{ready:true});
    assert.equal(jar.size,2);assert(ttl>=3600);
    step="home"; await checked("/",200);
    step="home_reload"; await checked("/",200);
    step="session"; const current=await checked(session,200);assert.equal((await current.json()).userId,actor);
    step="state"; const s=await checked(state,200);assert.equal((await s.json()).player.userId,actor);
    step="grid"; const g=await checked(grid,200);const a=await g.json();assert.equal(a.slots.length,16);
    jar.delete(proofName);
    step="session_reentry"; const re=await checked(session,200);capture(re,{minTTL:3600});assert(jar.has(proofName));
    assert.equal((await re.json()).userId,actor);
    step="grid_reentry"; const r=await checked(grid,200);assert.deepEqual(await r.json(),a);
    step="proof_replay"; await checked(route,409,{method:"POST",body:{ticket:proof},cookies:new Map()});
  }finally{
    if(hasGrant){
      const r=await request(session,{method:"POST",body:{action:"revoke"}});
      if(r.status!==200){step+=":revoke_failed:"+r.status;throw Error("OH_PROOF_REVOKE_FAILED");}
      capture(r);assert.equal(jar.size,0);hasGrant=false;
    }
  }
  assert(Date.now()+3600_000<farmStop);
  const owner=hmac(label+":4:"+coreStop);
  const key=createPublicKey({key:Buffer.from(sealPub,"base64"),format:"der",type:"spki"});
  const ciphertext=publicEncrypt({key,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"},Buffer.from(owner)).toString("base64url");
  console.log("FIXED664_COOKIE_PROOF_PASS ttl_seconds="+ttl+" reload=true reentry=true routes=true replay_rejected=true revoked=true");
  console.log("FIXED664_OWNER_SEALED "+ciphertext);
}catch{
  console.error("FIXED664_COOKIE_PROOF_FAIL "+step);
  process.exitCode=1;
}
