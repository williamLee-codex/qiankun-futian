const assert=require("node:assert/strict"),fs=require("node:fs"),p=require("node:path");
const ts=require(process.env.TS??"typescript");
const {AsyncLocalStorage}=require("node:async_hooks"), context=new AsyncLocalStorage();
const lib=p.resolve(__dirname,"../../artifacts/api-server/src/lib");
const uid=i=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
const actor=uid(1), launchToken="fvs1."+"x".repeat(43);
const url="postgres://test@127.0.0.1:56575/farm_v2_friend_one_click";
Object.assign(process.env,{NODE_ENV:"test",DATABASE_URL:url,PLATFORM_BASE_URL:"http://127.0.0.1:56777",
  FARM_V2_ONE_CLICK_FRIEND_PROOF:"1",FARM_V2_FRIEND_BATCH_CHILD_STAGING:"1"});
delete process.env.VERCEL_ENV;
const modules=new Map(), stored=new Map(), seen=[];
let knobs={}, time=Date.parse("2026-12-16T04:59:59.990+08:00");
const systemNow=Date.now;Date.now=()=>time;
const authorityPool={options:{connectionString:url},connect:async()=>({
  on(){},release(){seen.push(["release"]);},
  async query(sql,values) {
    seen.push([sql.split(" ")[0],values]);
    return {rows:[]};
  },
})};
const pool={options:{connectionString:url},async query(sql,values){
  if(sql.includes("inet_server_addr"))return {rows:[{isolated:!knobs.badDb}]};
  seen.push(["lookup",values]);return {rows:[stored.get(values.join(":"))].filter(Boolean)};
}};
const fake={
  "@workspace/db":{pool},
  "./farm-v2-authority-context":{farmAuthorityContext:context},
  "./farm-v2-authority":{farmAuthorityPool:authorityPool,farmAuthorityLockKey:id=>"farm-v2-authority:"+id},
  "./farm-v2-platform":{farmV2PlatformConnection:()=>({base:new URL(process.env.PLATFORM_BASE_URL),secret:"test"}),farmV2OperationBridgeHeaders:()=>({})},
  "./farm-v2-platform-fetch":{farmV2PlatformFetch:async (url,init)=>{
    assert.equal(url.pathname,"/api/replit/farm-v2/friends/authorization");
    const body=JSON.parse(init.body);
    assert.equal(body.launchToken,launchToken);assert.ok(!Object.hasOwn(body,"userId"));
    seen.push([body.phase,body]);
    if(body.phase==="begin"&&knobs.rollAtBegin)time+=25;
    if(body.phase==="begin"&&knobs.rejected)return {ok:false,status:403};
    return {ok:true,json:async()=>body.phase==="end"?{settled:!knobs.lostEnd}:
      {operationId:body.operationId,targetOperationId:knobs.badGrant?uid(8):body.targetOperationId,effectivePaidCrystals:1,targetPaidCrystals:0}};
  }},
  "./farm-v2-friend-batch-stage-core":{assertFriendBatchStageCoreActor:async x=>{assert.deepEqual(x,{actorId:actor,launchToken});},
    readFriendBatchStageCoreRoster:async()=>({allowed:true,ownerId:actor,friends:Array.from({length:50},(_,j)=>({id:uid(j+10),farmerEligible:false}))})},
  "./farm-v2-friend-actions":{mutateFarmV2FriendOneClick:async (op,roster)=>{
    seen.push(["native",op]);
    const state=context.getStore();
    const grant=seen.findLast(x=>x[0]==="begin")[1];
    assert.equal(state.userId,actor);assert.equal(state.operationId,grant.operationId);
    assert.equal(state.participants.find(x=>x.userId===op.targetId).operationId,grant.targetOperationId);
    assert.equal(state.targetQualification,0);
    assert.equal(startOfFarmDay(Date.now()),op.expectedFarmDayStart);
    assert.equal((await roster()).friends.length,50);
    const response={oneClick:true,successful:true,landIds:op.kind==="ASSIST"?[1,2]:[2]};
    stored.set([actor,op.requestId].join(":"),{action:`FRIEND:${op.kind}:${op.targetId}:AUTO`,response,transaction_state:"COMPLETED"});
    return response;
  }},
};
function load(file){
  if(modules.has(file))return modules.get(file).exports;
  const m={exports:{}};modules.set(file,m);
  const text=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("module","exports","require",text)(m,m.exports,n=>fake[n]??(n.startsWith(".")?load(p.resolve(p.dirname(file),n+".ts")):require(n)));
  return m.exports;
}
const {bindStagedFriendBatchChild}=load(p.join(lib,"farm-v2-friend-batch-stage-child.ts"));
const {friendBatchChildId}=load(p.join(lib,"farm-v2-borrow-all.ts"));
const {startOfFarmDay}=load(p.resolve(lib,"../../../qiankun-farm/src/game/v2/timeRuntime.ts"));
function setup(kind,request=uid(5),target=uid(10)){
  return {input:{actorId:actor,launchToken,requestId:request,kind},action:{actorId:actor,targetId:target,
    expectedFarmDayStart:startOfFarmDay(time),requestId:friendBatchChildId(actor,request,target,kind)}};
}
(async()=>{
  for(const [kind,request] of [["BORROW",uid(5)],["ASSIST",uid(6)]]){
    knobs={lostEnd:true};seen.length=0;
    const {input,action}=setup(kind,request);
    const stage=await bindStagedFriendBatchChild(input);
    const result=await stage.borrow(action);
    assert.deepEqual(result,{successful:true,landIds:kind==="BORROW"?[2]:[1,2]});
    const sequence=seen.map(x=>x[0]);
    assert.deepEqual(sequence,["lookup","select","select","INSERT","begin","native","UPDATE","end","release","lookup"]);
    const locks=seen.filter(x=>x[0]==="select").map(x=>x[1][0]);
    assert.deepEqual(locks,[`farm-v2-authority:${actor}`,`farm-v2-authority:${action.targetId}`]);
    assert.deepEqual(await stage.borrow(action),result);
    assert.equal(seen.filter(x=>x[0]==="native"||x[0]==="begin").length,2);
    await assert.rejects(stage.borrow({...action,actorId:uid(87)}),{message:"FRIEND_PROOF_NOT_CONFIRMED"});
  }
  const blocked=setup("BORROW",uid(7));
  knobs={badGrant:true};seen.length=0;
  await assert.rejects((await bindStagedFriendBatchChild(blocked.input)).borrow(blocked.action),{message:"INVALID_FRIEND_AUTHORIZATION"});
  assert.equal(seen.some(x=>x[0]==="native"),false);
  knobs={rejected:true};seen.length=0;
  await assert.rejects((await bindStagedFriendBatchChild(blocked.input)).borrow(blocked.action),{message:"MUTUAL_FRIEND_REQUIRED"});
  assert.equal(seen.some(x=>x[0]==="native"),false);
  knobs={rollAtBegin:true};seen.length=0;
  const during=await bindStagedFriendBatchChild(blocked.input);
  await assert.rejects(during.borrow(blocked.action),{message:"BORROW_ALL_FARM_DAY_ROLLED"});
  assert.equal(seen.some(x=>x[0]==="native"),false);
  assert.deepEqual(seen.filter(x=>["begin","end"].includes(x[0])).map(x=>x[0]),["begin","end"]);
  await assert.rejects(during.borrow(blocked.action),{message:"BORROW_ALL_FARM_DAY_ROLLED"});
  assert.equal(seen.filter(x=>x[0]==="begin").length,1);
  knobs={};seen.length=0;
  const past=setup("BORROW",uid(5));
  past.action.expectedFarmDayStart-=86400000;
  assert.deepEqual(await (await bindStagedFriendBatchChild(past.input)).borrow(past.action),{successful:true,landIds:[2]});
  assert.equal(seen.some(x=>x[0]==="begin"),false);
  const pastKey=[actor,"farm-borrow-all:"+past.action.expectedFarmDayStart+":"+past.action.requestId].join(":");
  const saved=stored.get(pastKey);
  stored.set(pastKey,{...saved,action:"FRIEND:ASSIST:"+past.action.targetId+":AUTO"});
  await assert.rejects((await bindStagedFriendBatchChild(past.input)).lookupReceipt(past.action),{message:"FRIEND_PROOF_NOT_CONFIRMED"});
  stored.set(pastKey,{...saved,response:{oneClick:true,successful:true,landIds:[1]}});
  await assert.rejects((await bindStagedFriendBatchChild(past.input)).lookupReceipt(past.action),{message:"FRIEND_PROOF_NOT_CONFIRMED"});
  knobs={badDb:true};
  await assert.rejects(bindStagedFriendBatchChild(blocked.input),{message:"FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY"});
  console.log("PASS: real Farm two-party authority wrapper + staged child adapter; crash-after-commit replay, no second write, 05:00 before/after Begin, and guard refusal (injected DB and Core).");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{Date.now=systemNow;});
