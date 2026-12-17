import type { CandidateHeldEndScope } from "./farm-v2-friend-authority";
import { farmV2PlatformFetch } from "./farm-v2-platform-fetch";
import { farmV2OperationBridgeHeaders, farmV2PlatformConnection } from "./farm-v2-platform";

const route="/api/replit/farm-v2/friends/fixed664-qa/authorization";
const origin=/^https:\/\/[a-z0-9-]+\.vercel\.app$/;
const compact=/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact=(value:unknown,key:string):value is Record<string,unknown> =>
  !!value && typeof value==="object" && !Array.isArray(value) && Object.keys(value).join()===key;
const token=(value:unknown):value is string =>
  typeof value==="string" && value.length<=3500 && compact.test(value);

/** No credentials or endpoints are supplied by the browser. The evidence
 * provider must check the Core signature and read the exact durable Farm pair.
 * Both requests go Farm -> Core; no regular End and no new route is mounted. */
export function makeFarmCandidateEndTransport(deps:{
  coreOrigin:string;
  farmDeployment:string;
  checkPrivateScope():Promise<boolean>;
  readAndSignFarmEvidence(challenge:string, expected:Readonly<CandidateHeldEndScope>):Promise<string>;
  recordCommittedEnd?(scope:Readonly<CandidateHeldEndScope>,proof:string):Promise<boolean>;
  scopedTransport?:typeof farmV2PlatformFetch;
}) {
  const enabled=()=>process.env.VERCEL_ENV==="preview" &&
    process.env.VERCEL_TARGET_ENV==="fixed664-qa" &&
    process.env.VERCEL_PROJECT_ID==="prj_yHLoOaazys2QKouxgRwWox4czYRy" &&
    process.env.VERCEL_DEPLOYMENT_ID===deps.farmDeployment &&
    /^dpl_[A-Za-z0-9]{20,40}$/.test(deps.farmDeployment) &&
    process.env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1==="1" &&
    process.env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1==="0" &&
    process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1==="0" &&
    process.env.FARM_V2_FRIEND_HOSTED_PREVIEW==="0" &&
    origin.test(deps.coreOrigin) && !/(r4kvz0i8s|gwim8ol3j)/.test(deps.coreOrigin);
  return async (input:Readonly<CandidateHeldEndScope>)=>{
    try{
      if(!enabled() || ![input.actorId,input.targetId,input.parentId,input.operationId,input.targetOperationId].every(v=>uuid.test(v)) ||
         input.actorId===input.targetId || input.operationId===input.targetOperationId ||
         !["ASSIST","BORROW"].includes(input.kind) || !Number.isSafeInteger(input.dayStart) || input.dayStart<0 ||
         !input.requestId.startsWith("farm-"+input.kind.toLowerCase()+"-all:"+input.dayStart+":") ||
         !uuid.test(input.requestId.slice(input.requestId.lastIndexOf(":")+1)) ||
         !/^fvs1\.[A-Za-z0-9_-]{43}$/.test(input.launchToken))return false;
      const {kind,launchToken,operationId,requestId,targetId,targetOperationId}=input;
      const outbound={kind,launchToken,operationId,requestId,targetId,targetOperationId};
      async function call(phase:"end-start"|"end-confirm",farmProof?:string):Promise<unknown>{
        if(!enabled()||!await deps.checkPrivateScope())return null;
        let bridge:Record<string,string>={};
        if(!deps.scopedTransport){
          const platform=farmV2PlatformConnection();
          if(platform.base.origin!==deps.coreOrigin||platform.base.protocol!=="https:" ||
             platform.sessionSecretHeader!=="x-farm-v2-shared-secret"||!platform.sessionSecret)return null;
          bridge=farmV2OperationBridgeHeaders(launchToken,platform.secret);
          if(!bridge["x-farm-v2-shared-secret"])return null;
        }
        const reply=await (deps.scopedTransport??farmV2PlatformFetch)(new URL(route,deps.coreOrigin),{
          method:"POST",headers:{"Content-Type":"application/json",...bridge,
            ...(deps.recordCommittedEnd?{Accept:"application/vnd.qiankun.farm-friend-committed-ack+json"}:{})},
          body:JSON.stringify({...outbound,phase,...(phase==="end-confirm"?{farmProof}:{})}),
          cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4500)
        });
        if(!reply.ok || !/^application\/json(?:;|$)/i.test(reply.headers.get("Content-Type")??""))return null;
        return reply.json();
      }
      async function accepted(output:unknown){
        if(!deps.recordCommittedEnd)return exact(output,"settled")&&output.settled===true;
        return exact(output,"settled,settlementProof")&&output.settled===true&&token(output.settlementProof)&&
          enabled()&&await deps.checkPrivateScope()&&await deps.recordCommittedEnd(input,output.settlementProof)===true;
      }
      const start=await call("end-start");
      if(exact(start,"settled")||exact(start,"settled,settlementProof"))return await accepted(start);
      if(!exact(start,"challenge")||!token(start.challenge)||!enabled()||!await deps.checkPrivateScope())return false;
      const proof=await deps.readAndSignFarmEvidence(start.challenge,input);
      if(!token(proof))return false;
      const ack=await call("end-confirm",proof);
      return await accepted(ack);
    }catch{return false;}
  };
}
