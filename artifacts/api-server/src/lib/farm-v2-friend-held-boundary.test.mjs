import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {test} from "node:test";
import {stripTypeScriptTypes} from "node:module";
const path=new URL("./farm-v2-friend-authority.ts",import.meta.url);
const source=stripTypeScriptTypes((await readFile(path,"utf8")).replace(/^import .*;\r?$/gm,""));
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
for(const mode of ["held","legacy","lost","pairOnly","recover","locked","mutationUnclear","pairCommitUnclear"])test(mode,async()=>{
 const calls=[],db=[];
 let ran=0,serial=40;
 const userId=id(1),targetId=id(2),child=id(3),parentId=id(4),dayStart=1;
 const batch=mode==="legacy"?{}:{batch:{parentId,dayStart}};
 process.env.FARM_V2_BRIDGE_SHARED_SECRET="synthetic";
 process.env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1="1";
 const fn=new Function("d", "const {farmV2PlatformFetch,randomUUID,farmAuthorityPool,farmAuthorityLockKey,farmAuthorityContext,farmV2OperationBridgeHeaders,farmV2PlatformConnection,friendBatchChildId}=d;"+source.replace("export async function","async function")+";return withFarmFriendAuthority")({
  async farmV2PlatformFetch(url,o){ const p=JSON.parse(o.body),held=url.pathname.endsWith("batch-authorization"),end=p.phase==="end";calls.push({held,p}); if(end)return Response.json({settled:true});if(mode==="lost")throw Error("lost");
    if(mode==="locked")return Response.json({error:"FRIEND_BATCH_LOCKED"},{status:409});
    return Response.json({operationId:p.operationId,targetOperationId:p.targetOperationId,effectivePaidCrystals:0,targetPaidCrystals:1,...(held&&mode!=="pairOnly"?{membership:{held:true,kind:p.kind,parentId,dayStart,required:30}}:{})});
  },
  randomUUID:()=>id(++serial),
  farmAuthorityPool:{async connect(){return {on(){},release(){},async query(q){db.push(q);if(mode==="pairCommitUnclear"&&q==="COMMIT")throw Error("unclear pair journal commit");return {rowCount:mode==="recover"&&q.startsWith("SELECT 1")?1:0}}}}},
  farmAuthorityLockKey:x=>x,
  farmAuthorityContext:{run(_c,work){return work()}},
  farmV2OperationBridgeHeaders:()=>({"x-farm-v2-shared-secret":"synthetic"}),
  farmV2PlatformConnection:()=>({base:"https://example.com",secret:""}),
  friendBatchChildId:()=>child
 });
 const body={userId,targetId,requestId:mode==="legacy"?child:"farm-assist-all:"+dayStart+":"+child,launchToken:"fvs1."+"a".repeat(43),kind:"ASSIST",expectedFarmDayStart:dayStart,...batch};
 const result=fn(body,async()=>{ran++;if(mode==="mutationUnclear")throw Error("unclear committed mutation");return 123});
 if(["legacy","held"].includes(mode))assert.equal(await result,123);else await assert.rejects(result);
 assert.equal(ran,["legacy","held","mutationUnclear"].includes(mode)?1:0);
 assert.equal(calls.length,["recover","pairCommitUnclear"].includes(mode)?0:["lost","pairOnly","mutationUnclear"].includes(mode)?1:2);
 for(const {p} of calls){assert.ok(!Object.hasOwn(p,"expectedFarmDayStart")&&!Object.hasOwn(p,"userId")&&!Object.hasOwn(p,"batch")); if(p.phase==="end")assert.ok(!Object.hasOwn(p,"parentId")&&!Object.hasOwn(p,"dayStart"));}
 if(calls[0])assert.equal(calls[0].held,mode!=="legacy");
 assert.equal(db.some(q=>q.includes("SET state='SETTLED'")),["legacy","held","locked"].includes(mode));
});
