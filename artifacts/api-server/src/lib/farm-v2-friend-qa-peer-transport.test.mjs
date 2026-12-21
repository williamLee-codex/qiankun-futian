import test from "node:test";
import assert from "node:assert/strict";
import {makeFarmQaPeerTransport} from "./farm-v2-friend-qa-peer-transport.ts";

const scope={farmOrigin:"https://isolated-farm.vercel.app",coreOrigin:"https://isolated-core.vercel.app",
 farmDeployment:"dpl_"+"h".repeat(24),farmSource:"a".repeat(40),expiresAt:2000};
const env={VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"fixed664-qa",VERCEL_URL:"isolated-farm.vercel.app",
 VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy",VERCEL_DEPLOYMENT_ID:scope.farmDeployment,VERCEL_GIT_COMMIT_SHA:scope.farmSource,
 FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1",FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:"0",FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0",
 FARM_V2_FRIEND_HOSTED_PREVIEW:"0",FARM_FRIEND_QA_PEER_SECRET:"q".repeat(43),PLATFORM_BASE_URL:"https://other.vercel.app"};
const from=(path)=>new URL("/api/replit/farm-v2/friends/fixed664-qa/"+path,scope.coreOrigin);
test("sends only trusted service credentials and the exact candidate payload to its pinned peer",async()=>{
 let seen;
 const transport=makeFarmQaPeerTransport({scope,env:()=>env,now:()=>1000,live:async()=>true,token:async()=>"a.b.c",
  send:async (url,init)=>{seen={url,init};return Response.json({ok:true});}});
 await transport(from("identity"),{method:"POST",body:"{}",redirect:"follow",headers:{
  "x-farm-v2-shared-secret":"foreign","x-vercel-trusted-oidc-idp-token":"foreign",
  "x-qiankun-farm-qa-oidc":"foreign","x-vercel-protection-bypass":"foreign","cookie":"foreign","authorization":"foreign"}});
 assert.equal(seen.url.href,from("identity").href);
 assert.equal(seen.init.redirect,"error");
 assert.deepEqual(Object.fromEntries(seen.init.headers),{
  "content-type":"application/json","x-farm-v2-shared-secret":env.FARM_FRIEND_QA_PEER_SECRET,
  "x-vercel-trusted-oidc-idp-token":"a.b.c","x-qiankun-farm-qa-oidc":"a.b.c"});
});
test("does not acquire authorization or send to production, retired or unapproved destinations",async()=>{
 let network=0,tokens=0;
 const make=(s=scope,e=env)=>makeFarmQaPeerTransport({scope:s,env:()=>e,now:()=>1000,live:async()=>true,
  token:async()=>{tokens++;return "a.b.c"},send:async()=>{network++;return Response.json({});}});
 for(const url of [new URL("https://other.vercel.app/"),from("delete-superuser"),from("identity?debug=1"),
                   new URL("/api/replit/farm-v2/identity",scope.coreOrigin)])
  await assert.rejects(make()(url,{method:"POST",body:"{}"}),/TRANSPORT_CLOSED/);
 await assert.rejects(make(scope,{...env,VERCEL_ENV:"production"})(from("identity"),{method:"POST",body:"{}"}),/TRANSPORT_CLOSED/);
 assert.equal(network,0);
 assert.equal(tokens,0);
});
