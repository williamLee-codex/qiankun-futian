import { farmV2PlatformFetch } from "./farm-v2-platform-fetch";

const farmProject="prj_yHLoOaazys2QKouxgRwWox4czYRy", coreProject="prj_0hL06cdlv0cUn60xaEjjWDinuEw0";
const issuerRef="jfedyxmfnhghwvszsycg", appId="qiankun-futian";
const origin=/^https:\/\/[a-z0-9-]+\.vercel\.app$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{40}$/, deployment=/^dpl_[A-Za-z0-9]{20,40}$/;
const token=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const paths=new Set(["/api/farm/v2/friends/assist-all-proof","/api/farm/v2/friends/borrow-all-proof"]);
const excluded=new Set(["27c600af-0d47-402f-bcb8-ad34679a2acc","8d4355a2-dd91-4392-b1f8-12b9ec52d4fc"]);
const approved=(value:string)=>origin.test(value)&&!/(r4kvz0i8s|gwim8ol3j)/.test(value);

type Scope=Readonly<{farmOrigin:string;coreOrigin:string;farmDeployment:string;coreDeployment:string;
 farmSource:string;coreSource:string;qaActors:readonly string[];expiresAt:number}>;
type VerifiedCoreIdentityPin=Readonly<{origin:string;project:string;deployment:string;source:string;target:string;
 issuerRef:string;expiresAt:number}>;
/** Candidate-only live session check on the existing Core identity route.
 * Scope and the independent deployment/auth-project attestation must come
 * from trusted runtime code, not the identity response or player headers.
 * No result is cached: the previously validated opaque session may be revoked.
 * Never pass an automation bypass or fall back to the legacy Replit secret.
 */
export function makeCandidateFriendLaunchVerifier(deps:{
  scope:Scope;
  readAttestedIdentityPin(signal:AbortSignal):Promise<VerifiedCoreIdentityPin|null>;
  env?:()=>Readonly<Record<string,string|undefined>>;
  now?:()=>number;
  fetchPlatform?:typeof farmV2PlatformFetch;
  scopedTransport?:typeof farmV2PlatformFetch;
}){
 const now=deps.now??Date.now;
 const env=deps.env??(()=>process.env);
 const fetchPlatform=deps.scopedTransport??deps.fetchPlatform??farmV2PlatformFetch;
 const scope=Object.freeze({...deps.scope,qaActors:Object.freeze([...deps.scope.qaActors])});
 return async function verifyActiveLaunch(request:Request,launchToken:string){
  try{
   const local=env(), t=now(), url=new URL(request.url);
   if(local.VERCEL_ENV!=="preview"||local.VERCEL_TARGET_ENV!=="fixed664-qa"||
      local.VERCEL_PROJECT_ID!==farmProject||local.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1!=="1"||
      local.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1!=="0"||local.FARM_V2_FRIEND_BATCH_OPERATOR_V1!=="0"||
      local.FARM_V2_FRIEND_HOSTED_PREVIEW!=="0"||
      (!deps.scopedTransport&&(local.FARM_V2_PLATFORM_AUTOMATION_SECRET||
       !local.FARM_V2_BRIDGE_SHARED_SECRET?.trim()||local.PLATFORM_BASE_URL!==scope.coreOrigin))||
      "https://"+local.VERCEL_URL!==scope.farmOrigin||local.VERCEL_DEPLOYMENT_ID!==scope.farmDeployment||
      local.VERCEL_GIT_COMMIT_SHA!==scope.farmSource||!approved(scope.farmOrigin)||!approved(scope.coreOrigin)||
      scope.farmOrigin===scope.coreOrigin||scope.farmDeployment===scope.coreDeployment||
      ![scope.farmDeployment,scope.coreDeployment].every(x=>deployment.test(x))||
      ![scope.farmSource,scope.coreSource].every(x=>sha.test(x))||
      !Number.isSafeInteger(t)||!Number.isSafeInteger(scope.expiresAt)||scope.expiresAt<=t||scope.expiresAt-t>7200000||
      scope.qaActors.length<1||scope.qaActors.length>64||new Set(scope.qaActors).size!==scope.qaActors.length||
      scope.qaActors.some(x=>!uuid.test(x)||excluded.has(x))||url.origin!==scope.farmOrigin||
      !paths.has(url.pathname)||url.search||url.hash||url.username||url.password||
      !["GET","POST"].includes(request.method)||request.signal.aborted||!token.test(launchToken)||
      request.headers.get("authorization")!=="Bearer "+launchToken||request.headers.has("x-launch-token"))return null;
   const signal=AbortSignal.any([request.signal,AbortSignal.timeout(5000)]);
   const pin=await deps.readAttestedIdentityPin(signal);
   if(!pin||pin.project!==coreProject||pin.target!=="fixed664-qa"||pin.issuerRef!==issuerRef||
      pin.origin!==scope.coreOrigin||pin.deployment!==scope.coreDeployment||pin.source!==scope.coreSource||
      !Number.isSafeInteger(pin.expiresAt)||Math.min(pin.expiresAt,scope.expiresAt)<=now()||signal.aborted)return null;
   // Default transport restricts credentials to PLATFORM_BASE_URL and adds
   // this runtime's Vercel OIDC proof for the already-approved one-way pair.
   const res=await fetchPlatform(new URL(deps.scopedTransport?"/api/replit/farm-v2/friends/fixed664-qa/identity":"/api/replit/farm-v2/identity",pin.origin),{
    method:"POST",redirect:"error",cache:"no-store",signal,
    headers:{"content-type":"application/json",...(!deps.scopedTransport?{"x-farm-v2-shared-secret":local.FARM_V2_BRIDGE_SHARED_SECRET!}:{})},
    body:JSON.stringify({launchToken,farmV2:true}),
   });
   if(!res.ok){
    if(deps.scopedTransport) console.warn("[fixed664-farm] identity-upstream-http",res.status);
    return null;
   }
   if(!/^application\/json(?:;|$)/i.test(res.headers.get("content-type")??"")){
    if(deps.scopedTransport) console.warn("[fixed664-farm] identity-upstream-content-type");
    return null;
   }
   const data=await res.json() as {userId?:unknown;appId?:unknown;expiresAt?:unknown}|null;
   if(data?.appId!==appId||typeof data?.userId!=="string"||!scope.qaActors.includes(data.userId)||
      typeof data.expiresAt!=="string"||signal.aborted)return null;
   const expiresAt=Math.min(Date.parse(data.expiresAt),pin.expiresAt,scope.expiresAt);
   if(!Number.isSafeInteger(expiresAt)||expiresAt<=now())return null;
   return Object.freeze({actorId:data.userId,appId,issuerRef,active:true as const,expiresAt});
  }catch{return null;}
 };
}
