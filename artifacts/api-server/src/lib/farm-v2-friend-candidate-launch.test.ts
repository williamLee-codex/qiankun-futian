import { describe, expect, it, vi } from "vitest";
import { makeCandidateFriendLaunchVerifier } from "./farm-v2-friend-candidate-launch";
const farmOrigin = "https://farm-new-qa.vercel.app", coreOrigin = "https://core-new-qa.vercel.app";
const actorId = "c415a130-6f53-4f87-817b-23a9569c4201";
const launchToken = "fvs1." + "a".repeat(43);
const now = 1000000;
const pin = { origin: coreOrigin, deployment: "dpl_" + "c".repeat(22), source: "c".repeat(40),
  project: "prj_0hL06cdlv0cUn60xaEjjWDinuEw0", target: "fixed664-qa", issuerRef: "jfedyxmfnhghwvszsycg", expiresAt: now+50000 };
const env={ VERCEL_ENV:"preview", VERCEL_TARGET_ENV:"fixed664-qa", VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy",
  VERCEL_URL:"farm-new-qa.vercel.app", VERCEL_DEPLOYMENT_ID:"dpl_"+"f".repeat(22), VERCEL_GIT_COMMIT_SHA:"a".repeat(40),
  FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1", FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:"0", FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0",
  FARM_V2_FRIEND_HOSTED_PREVIEW:"0", PLATFORM_BASE_URL:coreOrigin, FARM_V2_BRIDGE_SHARED_SECRET:"dedicated-key", REPLIT_APP_SHARED_SECRET:"not-sent" };
function fixture(patch:Record<string,string|undefined>={}, response:unknown={userId:actorId,appId:"qiankun-futian",expiresAt:new Date(now+60000).toISOString()}) {
 const http=vi.fn(async (_url:URL,_req:RequestInit)=>Response.json(response));
 const verify=vi.fn(async ()=>pin);
 const f=makeCandidateFriendLaunchVerifier({env:()=>({...env,...patch}),now:()=>now,readAttestedIdentityPin:verify,fetchPlatform:http,
  scope:{ farmOrigin,coreOrigin,coreDeployment:pin.deployment,coreSource:pin.source,
   farmDeployment:env.VERCEL_DEPLOYMENT_ID,farmSource:env.VERCEL_GIT_COMMIT_SHA,expiresAt:now+45000,qaActors:[actorId] }});
 return {http,verify,f};
}
const req=()=>new Request(farmOrigin+"/api/farm/v2/friends/assist-all-proof",{method:"POST",headers:{authorization:"Bearer "+launchToken}});
describe("candidate accepts only live opaque sessions from its pinned Core issuer",()=>{
 it("revalidates the existing dedicated identity API, with no legacy secret and a bounded grant",async()=>{
  const {f,http}=fixture();
  expect(await f(req(),launchToken)).toEqual({actorId,appId:"qiankun-futian",issuerRef:pin.issuerRef,active:true,expiresAt:now+45000});
  expect(await f(req(),launchToken)).not.toBeNull();
  expect(http).toHaveBeenCalledTimes(2);
  const [url, options]=http.mock.calls[0];
  expect(String(url)).toBe(coreOrigin+"/api/replit/farm-v2/identity");
  expect(new Headers(options.headers).get("x-farm-v2-shared-secret")).toBe("dedicated-key");
  expect(new Headers(options.headers).has("x-replit-shared-secret")).toBe(false);
  expect(options.redirect).toBe("error");
 });
 it.each([{FARM_V2_BRIDGE_SHARED_SECRET:""},{PLATFORM_BASE_URL:"https://other.vercel.app"},{VERCEL_ENV:"production"},
  {FARM_V2_PLATFORM_AUTOMATION_SECRET:"forbidden"}])("rejects the wrong transport before disclosing a credential (%j)",async patch=>{
  const {f,http}=fixture(patch);
  expect(await f(req(),launchToken)).toBeNull();
  expect(http).not.toHaveBeenCalled();
 });
 it("fails before network on a wrong attested issuer, and never accepts another user or stale identity",async()=>{
  const w=fixture(); w.verify.mockResolvedValueOnce({...pin,issuerRef:"other"});
  expect(await w.f(req(),launchToken)).toBeNull(); expect(w.http).not.toHaveBeenCalled();
  for (const response of [{userId:"27c600af-0d47-402f-bcb8-ad34679a2acc",appId:"qiankun-futian",expiresAt:new Date(now+60000).toISOString()},
   {userId:actorId,appId:"qiankun-futian",expiresAt:new Date(now).toISOString()},
   {userId:actorId,appId:"qiankun-futian"}]) expect(await fixture({},response).f(req(),launchToken)).toBeNull();
 });
});
