import {test} from "node:test";
import assert from "node:assert/strict";
import {makeCandidateOpenBoundJournal,journalApplySql} from "./farm-v2-friend-candidate-journal.mjs";
const actorId="55111111-aaaa-4aaa-8111-111111111111",requestId="55444444-aaaa-4aaa-8444-222222222222";
const marker="55777777-aaaa-4aaa-8777-222222222222", farmDeployment="dpl_0123456789abcdefghijklmnopq",coreDeployment="dpl_abcdefghijklmnopqrstuvwxyzZ";
const n=Date.UTC(2026,11,17,6);
const p={profile:"fixed664-qa",marker,farmDeployment,coreDeployment,farmSource:"a".repeat(40),coreSource:"b".repeat(40),
 farmHost:"farm-new-journal-qa.vercel.app",coreHost:"core-new-journal-qa.vercel.app",expiresAt:n+60000};
const scope={profile:"fixed664-qa",appId:"qiankun-futian",actorId,qaActors:[actorId],lease:{marker,farmDeployment,coreDeployment,expires:n+60000},
 sessionExpires:n+60000,signedCoreProofExpires:n+60000,coreOrigin:"https://"+p.coreHost,checkPrivateScope:async()=>true};
const key="farm-v2-candidate-friend-batch:"+actorId+":"+requestId;
const opaque="z".repeat(43);
const fixture=(mode)=>{
 let saved=null;const calls=[];
 const statement=async(login,sql,params)=>{
  calls.push([login,sql===journalApplySql?params[1]:sql]);
  if(sql!==journalApplySql)return {};
  assert.match(sql,/\.invoke_capability\(\$1,\$2,\$3::jsonb\)/);assert.equal(params.length,3);
  assert.equal(params[0],opaque);
  const [,action,payload]=params,value=JSON.parse(payload);
  if(action==="put")saved={plan:value,receipt:null,progress:{successful:0,skipped:0}};
  if(action==="checkpoint"){assert.equal(login,"tx");saved.progress=value;}
  if(action==="seal"){assert.equal(login,"tx");saved.receipt=value;}
  if(action==="lock")return {rows:[{out:mode!=="contended"}]};
  if(action==="check-lock")return {rows:[{out:mode!=="lost-lock"}]};
  return {rows:[{out:saved}]};
 };
 const pool={query:(s,p)=>statement("pool",s,p),async connect(){calls.push(["pool","connect"]);
  return {query:(s,p)=>statement("tx",s,p),release:bad=>calls.push(["tx","release:"+bad])};}};
 const open=makeCandidateOpenBoundJournal({pool,ambientPools:mode==="ambient"?[pool,{}]:[{},{}],now:()=>n,
  loadPinnedScope:async()=>mode==="retired"?{...p,coreHost:"core-r4kvz0i8s.vercel.app"}:p,
  verifyPoolBinding:async d=>d===pool&&mode!=="wrong-db",
  issueJournalCapability:async who=>mode==="no-capability"?null:{opaque,expiresAt:mode==="expired-capability"?n:n+30000,
    actorId:who.actorId,requestId:mode==="wrong-capability"?actorId:who.requestId,kind:who.kind,marker:who.marker}});
 return {open,calls};
};
for(const mode of ["ambient","retired","wrong-db","wrong-actor","wrong-profile","wrong-deployment","wrong-kind","no-capability","expired-capability","wrong-capability"])test("closed "+mode,async()=>{
 const {open,calls}=fixture(mode);
 const patch=mode==="wrong-actor"?{actorId:requestId}:mode==="wrong-profile"?{scope:{...scope,profile:"preview"}}:
 mode==="wrong-deployment"?{scope:{...scope,lease:{...scope.lease,coreDeployment:farmDeployment}}}:mode==="wrong-kind"?{kind:"SOCIAL"}:{};
 assert.equal(await open({actorId,requestId,kind:"ASSIST",scope,...patch}),null);
 assert.deepEqual(calls,[]);
});
for(const mode of ["success","failed-callback","contended","lost-lock"])test(mode,async()=>{
 const {open,calls}=fixture(mode);
 const {journal,withBatchLock,checkBatchFence}=await open({actorId,requestId,kind:"ASSIST",scope});
 const plan={actorId,requestId,kind:"ASSIST",targets:[],dayStart:n};
 await assert.rejects(journal.read(requestId,requestId));
 await assert.rejects(journal.putPlan({...plan,kind:"BORROW"}));
 await assert.rejects(journal.checkpoint(actorId,requestId,{successful:1,skipped:0}));
 await assert.rejects(withBatchLock(key+":wrong",async()=>true));
 assert.deepEqual(calls,[]);
 await journal.putPlan(plan);
 assert.deepEqual(calls,[["pool","put"]]);
 let runs=0;
 const work=withBatchLock(key,async()=>{
  runs++;
  if(!await checkBatchFence())throw Error("lost fence");
  if(mode==="failed-callback")throw Error("detected error");
  await journal.checkpoint(actorId,requestId,{successful:1,skipped:0});
  return journal.seal(actorId,requestId,{status:"complete",successful:1,skipped:0,pending:0});
 });
 if(mode==="contended"){assert.equal(await work,null);assert.equal(runs,0);}
 else if(mode==="success"){assert.equal((await work).successful,1);assert.equal(runs,1);}
 else{await assert.rejects(work);assert.equal(runs,1);}
 assert.deepEqual(calls.at(-2),["tx",mode==="success"?"COMMIT":"ROLLBACK"]);
 assert.deepEqual(calls.at(-1),["tx","release:"+(mode==="failed-callback"||mode==="lost-lock")]);
});

test("bound receipt read sends only issued credential, target and day, and rejects swapped target",async()=>{
 const targetId="55222222-aaaa-4aaa-8222-111111111111";
 const operationId="55777777-aaaa-4aaa-8777-111111111111",targetOperationId="55888888-aaaa-4aaa-8888-111111111111";
 const day=Date.UTC(2026,11,16,21), calls=[];
 const pool={connect(){throw Error("not needed");},async query(sql,args){
  assert.match(sql,/read_committed_child\(\$1,\$2::uuid,\$3::bigint\)/);
  calls.push(args);
  return {rows:[{out:{operationId,targetOperationId,coreSettled:true,
    receipt:{successful:true,oneClick:true,landIds:[1]}}}]};
 }};
 const open=makeCandidateOpenBoundJournal({pool,ambientPools:[{},{}],now:()=>n,
   loadPinnedScope:async()=>p,verifyPoolBinding:async()=>true,
   issueJournalCapability:async()=>({opaque,actorId,requestId,kind:"ASSIST",marker,expiresAt:n+12000})});
 const bound=await open({actorId,requestId,kind:"ASSIST",scope:{...scope,qaActors:[actorId,targetId]}});
 await assert.rejects(bound.readCommittedChild(actorId,day));
 assert.deepEqual(await bound.readCommittedChild(targetId,day),
  {operationId,targetOperationId,coreSettled:true,receipt:{oneClick:true,successful:true,landIds:[1]}});
 assert.deepEqual(calls,[[opaque,targetId,day]]);
});

test("candidate registration uses its own capability and a dedicated authority connection inside the active batch",async()=>{
 const targetId="55222222-aaaa-4aaa-8222-111111111111";
 const operationId="55777777-aaaa-4aaa-8777-111111111111",targetOperationId="55888888-aaaa-4aaa-8888-111111111111";
 const day=Date.UTC(2026,11,16,21), calls=[];
 const claim={actorId,targetId,kind:"ASSIST",parentId:requestId,dayStart:day,operationId,targetOperationId};
 const authority={async query(sql,args){
  assert.match(sql,/register_child\(\$1,\$2::uuid,\$3::bigint,\$4::uuid,\$5::uuid\)/);
  calls.push(args);return {rows:[{out:true}]};
 }};
 const batchClient={async query(){return {rows:[{out:true}]};},release(){}};
 const pool={async connect(){return batchClient;},async query(){throw Error("wrong connection");}};
 const open=makeCandidateOpenBoundJournal({pool,ambientPools:[{},{}],now:()=>n,
   loadPinnedScope:async()=>p,verifyPoolBinding:async()=>true,
   issueJournalCapability:async()=>({opaque,actorId,requestId,kind:"ASSIST",marker,expiresAt:n+12000})});
 const j=await open({actorId,requestId,kind:"ASSIST",scope:{...scope,qaActors:[actorId,targetId]}});
 await assert.rejects(()=>j.registerHeldChild(authority,claim));
 await j.withBatchLock(key,async()=>{
  await assert.rejects(()=>j.registerHeldChild(authority,{...claim,targetId:actorId}));
  await assert.rejects(()=>j.registerHeldChild(batchClient,claim));
  assert.equal(await j.registerHeldChild(authority,claim),true);
 });
 assert.deepEqual(calls,[[opaque,targetId,day,operationId,targetOperationId]]);
});

test("bound asset transaction rolls back on a failed calculation and returns a receipt only after COMMIT",async()=>{
 const targetId="55222222-aaaa-4aaa-8222-111111111111";
 const operationId="55777777-aaaa-4aaa-8777-111111111111",targetOperationId="55888888-aaaa-4aaa-8888-111111111111";
 const day=Date.UTC(2026,11,16,21),calls=[];
 const claim={actorId,targetId,kind:"ASSIST",parentId:requestId,dayStart:day,operationId,targetOperationId};
 const snapshot={actor:{warehouse:{}},target:{warehouse:{}},lands:[{land_id:1}]};
 const sqlCommit={oneClick:true,successful:true,landIds:[1]};
 const patch={lands:[{id:1,version:0,remaining:0,credit:1,ownerCredit:10}],interaction:{}};
 const asset={async query(sql,args){
  if(!args){calls.push(sql);return {};}
  assert.match(sql,/\.asset_tx\(/);
  assert.deepEqual(args.slice(0,5),[opaque,targetId,day,operationId,targetOperationId]);
  if(args[5]===null){calls.push("prepare");return {rows:[{out:snapshot}]};}
  assert.deepEqual(JSON.parse(args[5]),patch);calls.push("persist");return {rows:[{out:sqlCommit}]};
 },release(destroy){calls.push("release:"+destroy);}};
 const batch={async query(){return {rows:[{out:true}]};},release(){}};
 let opens=0;
 const pool={async connect(){return opens++===0?batch:asset;},async query(){throw Error("must use a pinned client");}};
 const open=makeCandidateOpenBoundJournal({pool,ambientPools:[{},{}],now:()=>n,
  loadPinnedScope:async()=>p,verifyPoolBinding:async()=>true,
  issueJournalCapability:async()=>({opaque,actorId,requestId,kind:"ASSIST",marker,expiresAt:n+12000})});
 const j=await open({actorId,requestId,kind:"ASSIST",scope:{...scope,qaActors:[actorId,targetId]}});
 await assert.rejects(()=>j.runAssetTransaction(claim,()=>patch));
 await j.withBatchLock(key,async()=>{
  await assert.rejects(()=>j.runAssetTransaction(claim,()=>{throw Error("calculation failed");}),/calculation failed/);
  assert.deepEqual(await j.runAssetTransaction(claim,(received)=>{assert.deepEqual(received,snapshot); return patch;}),sqlCommit);
 });
 assert.deepEqual(calls,["BEGIN ISOLATION LEVEL READ COMMITTED","prepare","ROLLBACK","release:false",
   "BEGIN ISOLATION LEVEL READ COMMITTED","prepare","persist","COMMIT","release:false"]);
});
