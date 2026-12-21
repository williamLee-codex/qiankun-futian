import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {test} from "node:test";
import {stripTypeScriptTypes} from "node:module";

const src=stripTypeScriptTypes((await readFile(new URL("./farm-v2-friend-authority.ts",import.meta.url),"utf8")).replace(/^import .*;\r?$/gm,""));
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const load=new Function("d","const {process,farmV2PlatformFetch,randomBytes,randomUUID,isCandidateFriendDatabase,farmAuthorityPool,farmAuthorityLockKey,farmAuthorityContext,farmV2OperationBridgeHeaders,farmV2PlatformConnection,friendBatchChildId}=d;"+src.replace(/^export /gm,"")+";return withFarmFriendAuthority");
for(const mode of ["ack","lost-ack","threshold","missing-end"])test("candidate End: "+mode,async()=>{
 const events=[];
 const userId=id(1),targetId=id(2),child=id(3),parentId=id(4),dayStart=1;
 const requestId="farm-assist-all:"+dayStart+":"+child;
 const launchToken="fvs1."+"a".repeat(43);
 const base=new URL("https://private-candidate.vercel.app");
 let serial=40;
 const database={pool:{async connect(){return {on(){},release(){},async query(s){if(s.includes("SET state='SETTLED'"))events.push("local");if(s.includes("SET core_settled_at="))events.push("ack-stored");return {rowCount:0}}}}}};
 const fn=load({
   process:{env:{FARM_V2_BRIDGE_SHARED_SECRET:"synthetic",FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1",VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"fixed664-qa",VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy",FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:"0",FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0"}},
   randomBytes:n=>Buffer.alloc(n,4),randomUUID:()=>id(++serial),friendBatchChildId:()=>child,
   isCandidateFriendDatabase:x=>x===database,
   farmAuthorityPool:{async connect(){throw Error("ambient pool used");}},
   farmAuthorityLockKey:x=>x,
   farmAuthorityContext:{run(_c,work){return work()}},
   farmV2OperationBridgeHeaders:()=>({"x-farm-v2-shared-secret":"synthetic"}),
   farmV2PlatformConnection:()=>({base,secret:"synthetic",sessionSecret:"synthetic",sessionSecretHeader:"x-farm-v2-shared-secret"}),
   async farmV2PlatformFetch(url,options){
     const p=JSON.parse(options.body);
     if(!url.pathname.endsWith("/batch-authorization")){events.push("legacy-end");return Response.json({settled:true});}
     events.push("begin");
     if(mode==="threshold")return Response.json({error:"FRIEND_BATCH_LOCKED"},{status:409});
     return Response.json({operationId:p.operationId,targetOperationId:p.targetOperationId,effectivePaidCrystals:0,targetPaidCrystals:1,membership:{held:true,kind:"ASSIST",parentId,dayStart,required:30}});
   }
 });
 const candidate={database,coreOrigin:base.origin,live:async()=>true,verifyHeldGrant:async()=>Date.now()+60000};
 if(mode!=="missing-end")candidate.settleHeldChild=async p=>{
   assert.deepEqual(p,{actorId:userId,targetId,kind:"ASSIST",parentId,dayStart,requestId,operationId:id(41),targetOperationId:id(42),launchToken});
   events.push("paired-end");return mode==="ack";
 };
 const call=fn({userId,targetId,kind:"ASSIST",requestId,launchToken,batch:{parentId,dayStart},candidate},async()=>{events.push("mutate");return 123;});
 if(mode==="ack"){assert.equal(await call,123);assert.deepEqual(events,["begin","mutate","local","paired-end","ack-stored"]);}
 if(mode==="lost-ack"){await assert.rejects(call,/RECOVERY_REQUIRED/);assert.deepEqual(events,["begin","mutate","local","paired-end"]);}
 if(mode==="threshold"){await assert.rejects(call,/FRIEND_BATCH_LOCKED/);assert.deepEqual(events,["begin"]);}
 if(mode==="missing-end"){await assert.rejects(call,/CANDIDATE_CLOSED/);assert.deepEqual(events,[]);}
});
