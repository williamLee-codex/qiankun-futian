import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const text=(await readFile(new URL("./farm-v2-friend-authority.ts",import.meta.url),"utf8")).replace(/^import .*;\r?$/gm,"");
const wire=stripTypeScriptTypes(text).replace("export async function","async function");
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
for(const mode of ["valid","verification-denied","verification-expired","wrong-origin","release-conflict","proof-sandbox"])test(mode,async()=>{
 let connects=0,run=0,settles=0,seen=[],verifications=0,seq=4;
 Object.assign(process.env,{FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1",FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:mode==="release-conflict"?"1":"0",FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0",FARM_V2_BRIDGE_SHARED_SECRET:"fixture",
  VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"fixed664-qa",VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy"});
 const database={pool:{async connect(){connects++;return {on(){},release(){},async query(q){if(q.includes("SET state='SETTLED'"))settles++;return {rowCount:0}}}}}};
 const fn=new Function("d","const {farmV2PlatformFetch,randomBytes,randomUUID,isCandidateFriendDatabase,farmAuthorityPool,farmAuthorityLockKey,farmAuthorityContext,farmV2OperationBridgeHeaders,farmV2PlatformConnection,friendBatchChildId}=d;"+wire+";return withFarmFriendAuthority")({
  randomBytes:()=>Buffer.alloc(32,1),
  friendBatchChildId:()=>id(3),farmAuthorityLockKey:x=>x,randomUUID:()=>id(++seq),
  farmV2OperationBridgeHeaders:()=>({"x-farm-v2-shared-secret":"fixture"}),
  farmV2PlatformConnection:()=>({base:new URL("https://fixture-core.vercel.app"),secret:"",sessionSecretHeader:"x-farm-v2-shared-secret",sessionSecret:"fixture"}),
  farmAuthorityContext:{run:(_,cb)=>cb()},
  isCandidateFriendDatabase:x=>x===database,
  farmAuthorityPool:{async connect(){throw Error("ambient pool used");}},
  async farmV2PlatformFetch(url,init){
    seen.push(url.pathname);
    const b=JSON.parse(init.body);
    if(url.pathname.endsWith("/batch-authorization"))assert.equal(b.heldNonce,Buffer.alloc(32,1).toString("base64url"));
    else assert.ok(!Object.hasOwn(b,"heldNonce"));
    if(url.pathname.endsWith("/batch-authorization"))return Response.json({operationId:b.operationId,targetOperationId:b.targetOperationId,effectivePaidCrystals:0,targetPaidCrystals:0,membership:{held:true,kind:"ASSIST",parentId:id(8),dayStart:1,required:30},signedCore:"synthetic"});
    return Response.json({settled:true});
  }
 });
 const validUntil=Date.now()+10000;
 const op={userId:id(1),targetId:id(2),requestId:"farm-assist-all:1:"+id(3),launchToken:"fvs1."+"a".repeat(43),kind:"ASSIST",
  batch:{parentId:id(8),dayStart:1},candidate:{database,settleHeldChild:async()=>true,coreOrigin:mode==="wrong-origin"?"https://foreign.example":"https://fixture-core.vercel.app",
    live:async()=>mode!=="proof-sandbox",
    async verifyHeldGrant(frame,reply){verifications++;assert.deepEqual(frame,{actorId:id(1),targetId:id(2),kind:"ASSIST",parentId:id(8),
      requestId:op.requestId,dayStart:1,operationId:id(5),targetOperationId:id(6),nonce:Buffer.alloc(32,1).toString("base64url")});assert.equal(reply.signedCore,"synthetic");
      return mode==="verification-denied"?null:mode==="verification-expired"?Date.now()-1:validUntil;
    }}};
 const work=fn(op,async until=>{assert.equal(until,validUntil);run++;return 1;});
 if(mode==="valid")assert.equal(await work,1);else await assert.rejects(work);
 assert.equal(run,mode==="valid"?1:0);
 assert.equal(settles,mode==="valid"?1:0);
 const called=["valid","verification-denied","verification-expired"].includes(mode);
 assert.equal(connects,called?1:0);assert.equal(verifications,called?1:0);
 assert.deepEqual(seen,called?["/api/replit/farm-v2/friends/fixed664-qa/batch-authorization"]:[]);
});
