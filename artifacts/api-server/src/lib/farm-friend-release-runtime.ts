import { createPublicKey } from "node:crypto";
import { createScopedFarmFriendReleaseConnection, pool } from "@workspace/db";
import { farmAuthorityPool } from "./farm-v2-authority";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { verifyFriendBatchStageRoster } from "./farm-v2-friend-batch-stage-core";
import { farmV2PlatformConnection, farmV2OperationBridgeHeaders } from "./farm-v2-platform";
import { farmV2PlatformFetch } from "./farm-v2-platform-fetch";
import { friendBatchChildId, verifyFriendBatchUnlock, type BorrowAllPlan, type BorrowAllResult } from "./farm-v2-borrow-all";
import { runJournaledBorrowAll, type BorrowAllJournal } from "./farm-v2-borrow-all-journal";
import { mutateFarmV2FriendHeldRelease } from "./farm-v2-friend-actions";
import { bindProductionFriendBatchChild, type FriendReleaseScope, type FriendReleasePair } from "./farm-friend-production-binder.mjs";
import { makeProductionHeldVerifier } from "./farm-friend-release-held-verifier.mjs";
import { recoverProductionFriendPair } from "./farm-friend-release-exact-end.mjs";

type Input={actorId:string;launchToken:string;requestId:string;kind:"ASSIST"|"BORROW";mode:"start"|"receipt"};
const denied=()=>({status:404,body:{error:"FRIEND_BATCH_NOT_ENABLED"}});
const sha=/^[0-9a-f]{40}$/;
const deployment=/^dpl_[A-Za-z0-9]{20,40}$/;
const pools = new Map<string,ReturnType<typeof createScopedFarmFriendReleaseConnection>>();
function exactPool(dsn:string|undefined, role:string, host:string|undefined) {
  if(!dsn||!host)throw Error("FARM_FRIEND_BATCH_DISABLED");
  let p=pools.get(role);
  if(!p){p=createScopedFarmFriendReleaseConnection(dsn,role,host);pools.set(role,p);}
  if(p.options.connectionString && new URL(p.options.connectionString).hostname!==host)
    throw Error("FARM_FRIEND_BATCH_DISABLED");
  return p;
}
const attestation="select current_database() as db,session_user as role, r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb as privileged from pg_catalog.pg_roles r where r.rolname=session_user";
async function matches(source:Pick<typeof pool,"query">,db:string|undefined,role:string) {
  if(!db)return false;
  const {rows:[x]}=await source.query(attestation);
  return x?.db===db&&x.role===role&&x.privileged===false;
}

/** Mounted behind authenticated Farm middleware, independently attested and default closed. */
export async function runFarmV2FriendBatchRelease(input:Readonly<Input>) {
  if(process.env.FARM_V2_FRIEND_BATCH_RELEASE_ENABLED!=="1" || process.env.VERCEL_ENV!=="production" ||
     process.env.VERCEL_PROJECT_ID!=="prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL")return denied();
  const e=process.env;
  const pins={keyId:e.FARM_V2_FRIEND_RELEASE_KEY_ID,coreSource:e.FARM_V2_FRIEND_RELEASE_CORE_SOURCE,
    coreDeployment:e.FARM_V2_FRIEND_RELEASE_CORE_DEPLOYMENT,farmSource:e.VERCEL_GIT_COMMIT_SHA,
    farmDeployment:e.VERCEL_DEPLOYMENT_ID} as Record<string,string>;
  if(!pins.keyId||!sha.test(pins.coreSource??"")||!sha.test(pins.farmSource??"")||
     !deployment.test(pins.coreDeployment??"")||!deployment.test(pins.farmDeployment??"")||
     pins.coreDeployment===pins.farmDeployment||e.FARM_V2_FRIEND_RELEASE_ATTESTED_DEPLOYMENT!==pins.farmDeployment||
     !e.FARM_V2_FRIEND_RELEASE_CORE_HOST||!e.FARM_V2_FRIEND_RELEASE_PUBLIC_SPKI_B64)
    return denied();
  const {base,secret,sessionSecret,sessionSecretHeader}=farmV2PlatformConnection();
  if(base.protocol!=="https:"||base.host!==e.FARM_V2_FRIEND_RELEASE_CORE_HOST||
     !sessionSecret||sessionSecretHeader!=="x-farm-v2-shared-secret")return denied();
  const bridge=farmV2OperationBridgeHeaders(input.launchToken,secret);
  if(!bridge["x-farm-v2-shared-secret"])return denied();
  const runtime=pool;
  if(!e.FARM_V2_FRIEND_RELEASE_FARM_DB_HOST||!runtime.options.connectionString||new URL(runtime.options.connectionString).hostname!==e.FARM_V2_FRIEND_RELEASE_FARM_DB_HOST)return denied();
  const verifier=exactPool(e.FARM_V2_FRIEND_RELEASE_VERIFIER_DSN,"farm_v2_friend_release_verifier", e.FARM_V2_FRIEND_RELEASE_FARM_DB_HOST);
  const coreOperator=exactPool(e.FARM_V2_FRIEND_RELEASE_CORE_OPERATOR_DSN,"farm_v2_friend_release_core_operator", e.FARM_V2_FRIEND_RELEASE_CORE_DB_HOST);
  const farmOperator=exactPool(e.FARM_V2_FRIEND_RELEASE_FARM_OPERATOR_DSN,"farm_v2_friend_release_farm_operator", e.FARM_V2_FRIEND_RELEASE_FARM_DB_HOST);
  async function verifyOperatorRuntime(){
    const checks=await Promise.all([
      matches(coreOperator,e.FARM_V2_FRIEND_RELEASE_CORE_DB,"farm_v2_friend_release_core_operator"),
      matches(farmOperator,e.FARM_V2_FRIEND_RELEASE_FARM_DB,"farm_v2_friend_release_farm_operator")
    ]);
    return checks.every(Boolean);
  }
  async function verifyRuntime(){
    const [r,v,o]=await Promise.all([
      matches(runtime,e.FARM_V2_FRIEND_RELEASE_FARM_DB,"farm_v2_runtime"),
      matches(verifier,e.FARM_V2_FRIEND_RELEASE_FARM_DB,"farm_v2_friend_release_verifier"),verifyOperatorRuntime()
    ]);
    return r&&v&&o;
  }
  async function post(path:string,body:object,headers:Record<string,string> = bridge){
    const response=await farmV2PlatformFetch(new URL(path,base),{method:"POST",headers:{...headers,"content-type":"application/json"},
      body:JSON.stringify({launchToken:input.launchToken,...body}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error(response.status===403?"FRIEND_BATCH_LOCKED":"FARM_FRIEND_BATCH_ATTEMPT_UNCONFIRMED");
    return await response.json();
  }
  const identity=await post("/api/replit/farm-v2/identity",{farmV2:true},{[sessionSecretHeader]:sessionSecret});
  if(identity?.appId!=="qiankun-futian"||identity.userId!==input.actorId||!await verifyRuntime())return denied();
  const path="/api/replit/farm-v2/friends";
  const loadRoster=async()=>verifyFriendBatchUnlock(await verifyFriendBatchStageRoster(input.actorId,{
    authenticate:async()=>identity,readRoster:()=>post(path,{}),readTarget:id=>post(path,{targetId:id})
  }),input.actorId,input.kind);

  async function journalRPC(verb:string,value?:unknown) {
    const {rows:[r]}=await runtime.query("select farm_v2_friend_batch_release.journal($1,$2,$3,$4,$5) as row",
      [input.actorId,input.requestId,input.kind,verb,value===undefined?null:JSON.stringify(value)]);
    if(!r?.row && verb!=="read")throw Error("FARM_FRIEND_BATCH_DISABLED");
    return r?.row??null;
  }
  const journal:BorrowAllJournal={read:()=>journalRPC("read"),putPlan:(p:BorrowAllPlan)=>journalRPC("open",p),
    checkpoint:async(_a,_r,progress)=>{await journalRPC("checkpoint",progress)},
    seal:async(_a,_r,receipt)=>(await journalRPC("seal",receipt)).receipt};
  const saved=await journal.read(input.actorId,input.requestId);
  if(input.mode==="receipt"){
    if(!saved)return {status:404,body:{error:"FRIEND_BATCH_RECEIPT_NOT_FOUND",batchReady:true}};
    if(saved.receipt) return safe(saved.receipt);
    const {successful,skipped}=saved.progress??{successful:0,skipped:0};
    return safe({status:"pending",successful,skipped,pending:saved.plan.targets.length-successful-skipped});
  }

  const publicKey=createPublicKey({key:Buffer.from(e.FARM_V2_FRIEND_RELEASE_PUBLIC_SPKI_B64,"base64"),format:"der",type:"spki"});
  const witnessed=makeProductionHeldVerifier({pins,publicKey,storeVerifiedHold:async p=>{
    const {rows:[r]}=await verifier.query("select farm_v2_friend_batch_release.record_verified_hold($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as saved",
      [p.actorId,p.targetId,p.parentId,p.requestId,p.kind,p.dayStart,p.operationId,p.targetOperationId,p.heldDigest,p.verifiedAtMs,p.expiresAtMs]);
    return r?.saved===true?{...p,persisted:true}:null;
  }});
  type Qualification={effectivePaidCrystals:number;targetPaidCrystals:number;heldDigest:string};
  async function pairRPC(p:FriendReleaseScope,create=false){
    const {rows:[r]}=await runtime.query("select farm_v2_friend_batch_release.pair($1,$2,$3,$4,$5,$6,$7) as row",
      [p.actorId,p.targetId,p.parentId,p.requestId,p.kind,p.dayStart,create]);
    return r?.row??null;
  }
  const grants=new Map<string,Qualification>();
  const end=(operationId:string)=>recoverProductionFriendPair({
    operationId,caseId:"friend-release:"+operationId,operator:"farm-release-service",evidence:"exact durable held child"
  },{
    verifyOperatorRuntime,core:coreOperator,farm:farmOperator,
    audit:async (row:unknown)=>{console.info("farm_friend_release_exact_end",row);}
  });
  const child=await bindProductionFriendBatchChild(input,{
    verifyRuntime,verifyCoreLaunch:async()=>({appId:identity.appId,actorId:identity.userId}),
    deriveChildId:friendBatchChildId,
    readPair:async (p:FriendReleaseScope)=>{
      const result=await pairRPC(p);
      if(result?.state==="COMMITTED"&&!result.coreSettled) {
        await end(result.operationId);
        return await pairRPC(p);
      }
      return result;
    },
    registerHeldChild:(p:FriendReleaseScope)=>pairRPC(p,true),
    beginRosterHeldChild:(p:FriendReleasePair)=>post("/api/replit/farm-v2/friends/batch-authorization",{
      targetId:p.targetId,parentId:p.parentId,requestId:p.requestId,kind:p.kind,dayStart:p.dayStart,
      operationId:p.operationId,targetOperationId:p.targetOperationId}),
    verifyAndPersistHeldGrant:async (p:FriendReleasePair,raw:unknown)=>{
      const verified=await witnessed(p,raw);
      if(verified)grants.set(p.operationId,verified);
      return verified;
    },
    runAssetTransaction:async (p:FriendReleasePair,roster:typeof loadRoster)=>{
      const h=grants.get(p.operationId);
      grants.delete(p.operationId);
      if(!h)throw Error("FARM_FRIEND_BATCH_ATTEMPT_UNCONFIRMED");
      const participants=[{userId:p.actorId,operationId:p.operationId},{userId:p.targetId,operationId:p.targetOperationId}]
        .sort((x,y)=>x.userId.localeCompare(y.userId));
      return farmAuthorityContext.run({operationId:p.operationId,userId:p.actorId,
        qualification:h.effectivePaidCrystals,targetQualification:h.targetPaidCrystals,participants},()=>
        mutateFarmV2FriendHeldRelease({userId:p.actorId,targetId:p.targetId,requestId:p.requestId,
          kind:p.kind,expectedFarmDayStart:p.dayStart},roster,h.heldDigest));
    },
    // readPair uses the exact audited operator; do not fall back to generic End.
    settleHeldChild:async ()=>null,recordCommittedEnd:async()=>false,
  });
  async function exclusive(run:()=>Promise<BorrowAllResult>){
    const lock=await farmAuthorityPool.connect();
    lock.on("error",()=>{});
    const key="farm-v2-release-batch:"+input.actorId+":"+input.requestId;
    try{
      const {rows:[row]}=await lock.query("select pg_try_advisory_lock(hashtextextended($1,0)) as held",[key]);
      if(row?.held!==true)return null;
      return await run();
    } finally {lock.release(true);}
  }
  const cutoff=Date.now()+8_000;
  return safe(await runJournaledBorrowAll({actorId:input.actorId,requestId:input.requestId,
    kind:input.kind,now:Date.now,loadRoster,journal,runExclusive:exclusive,hasBudget:()=>Date.now()<cutoff,
    borrow:a=>child.mutateHeldChild(a,loadRoster),lookupReceipt:child.readChildReceipt}));
}
function safe(x:{status:string;successful:number;skipped:number;pending:number}){
  if(!["complete","pending","expired"].includes(x.status)||
     ![x.successful,x.skipped,x.pending].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=512))
    return {status:503,body:{error:"FARM_FRIEND_BATCH_ATTEMPT_UNCONFIRMED"}};
  return {status:200,body:{status:x.status,successful:x.successful,skipped:x.skipped,pending:x.pending}};
}
