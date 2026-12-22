import {getVercelOidcToken} from "@vercel/oidc";

type Env=Readonly<Record<string,string|undefined>>;
type PeerScope=Readonly<{farmOrigin:string;coreOrigin:string;farmDeployment:string;farmSource:string;expiresAt:number}>;
const corePath="/api/replit/farm-v2/friends/fixed664-qa/";
const releasePath=corePath+"release-proof-begin";
const allowed=new Set([corePath+"identity",corePath+"peer-proof",corePath+"batch-authorization",corePath+"authorization",corePath+"roster"]);
const closed=()=>Error("FARM_QA_PEER_TRANSPORT_CLOSED");

/** Scoped preview transport; do not derive its origin, credentials or OIDC
 * options from ambient platform settings or incoming HTTP request headers. */
export function makeFarmQaPeerTransport({scope,env,live,token=getVercelOidcToken,send=fetch,now=Date.now}:{
 scope:PeerScope;env:()=>Env;live:()=>Promise<boolean>;
 token?:()=>Promise<string>;send?:typeof fetch;now?:()=>number;
}){
 const p=Object.freeze({...scope});
 function permitted(e:Env,url:URL,t:number){
  return e.VERCEL_ENV==="preview"&&e.VERCEL_TARGET_ENV==="fixed664-qa"&&
   e.VERCEL_PROJECT_ID==="prj_yHLoOaazys2QKouxgRwWox4czYRy"&&
   e.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1==="1"&&e.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1==="0"&&
   e.FARM_V2_FRIEND_BATCH_OPERATOR_V1==="0"&&e.FARM_V2_FRIEND_HOSTED_PREVIEW==="0"&&
   "https://"+e.VERCEL_URL===p.farmOrigin&&e.VERCEL_DEPLOYMENT_ID===p.farmDeployment&&e.VERCEL_GIT_COMMIT_SHA===p.farmSource&&
   Number.isSafeInteger(t)&&Number.isSafeInteger(p.expiresAt)&&p.expiresAt>t&&p.expiresAt-t<=(e.FARM_FRIEND_QA_RELEASE_PROOF_V1==="1"?1800000:7200000)&&
   /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(p.coreOrigin)&&p.coreOrigin!==p.farmOrigin&&
   !/(r4kvz0i8s|gwim8ol3j)/.test(p.coreOrigin)&&url.origin===p.coreOrigin&&(e.FARM_FRIEND_QA_RELEASE_PROOF_V1==="1"
    ? (url.pathname===releasePath||(allowed.has(url.pathname)&&url.pathname!==corePath+"batch-authorization"&&url.pathname!==corePath+"authorization"))
    : allowed.has(url.pathname))&&
   !url.username&&!url.password&&!url.search&&!url.hash;
 }
 return async function call(url:URL,init:RequestInit){
  // Snapshot mutable inputs before awaiting scope checks.
  const target=new URL(url.href), incoming=new Headers(init.headers),body=init.body,signal=init.signal;
  const initial=env(),secret=initial.FARM_FRIEND_QA_PEER_SECRET;
  if(init.method!=="POST"||typeof body!=="string"||body.length>16384||signal?.aborted||
     !secret||!/^[A-Za-z0-9_-]{43,128}$/.test(secret)||!permitted(initial,target,now())||
     !await live())throw closed();
  const oidc=await token();
  const final=env();
  if(signal?.aborted||final.FARM_FRIEND_QA_PEER_SECRET!==secret||!permitted(final,target,now())||
     !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(oidc))throw closed();
  // Vercel uses the reserved header at the edge. Keep the same platform-issued
  // proof available to the pinned Core application verifier independently.
  const headers=new Headers({"content-type":"application/json","x-farm-v2-shared-secret":secret,
   "x-vercel-trusted-oidc-idp-token":oidc,"x-qiankun-farm-qa-oidc":oidc});
  if(incoming.get("accept")==="application/vnd.qiankun.farm-friend-committed-ack+json")
   headers.set("accept","application/vnd.qiankun.farm-friend-committed-ack+json");
  return send(target,{method:"POST",headers,body,redirect:"error",cache:"no-store",
   signal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000)});
 };
}
