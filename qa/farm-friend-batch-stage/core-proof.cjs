const assert=require("node:assert/strict"),fs=require("node:fs"),p=require("node:path");
const ts=require(process.env.TS ?? "typescript");
const lib=p.resolve(__dirname,"../../artifacts/api-server/src/lib");
const modules=new Map(), calls=[];
let Fetch, authConfig;
function load(file){
  if(modules.has(file))return modules.get(file).exports;
  const module={exports:{}};modules.set(file,module);
  const names={
    "./farm-v2-platform-fetch":{farmV2PlatformFetch:(...x)=>Fetch(...x)},
    "./farm-v2-platform":{farmV2PlatformConnection:()=>authConfig,farmV2OperationBridgeHeaders:(_,__)=>({"x-farm-v2-shared-secret":authConfig.sessionSecret})},
  };
  const body=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("module","exports","require",body)(module,module.exports,name=>names[name]??(name.startsWith(".")?load(p.resolve(p.dirname(file),name+".ts")):require(name)));
  return module.exports;
}
const bridge=load(p.join(lib,"farm-v2-friend-batch-stage-core.ts"));
const {verifyFriendBatchUnlock,makeBorrowAllPlan}=load(p.join(lib,"farm-v2-borrow-all.ts"));
const uid=i=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
const actor=uid(1), appId="qiankun-futian", launchToken="fvs1."+"z".repeat(43);
const raw=n=>({friends:Array.from({length:n},(_,i)=>({id:uid(i+10)}))});
const bad={message:"FRIEND_DAILY_LIMIT_UNVERIFIED"};
const env={NODE_ENV:"test",FARM_V2_FRIEND_BATCH_CORE_STAGING:"1"};
function bind(handler){
  calls.length=0;
  authConfig={base:new URL("http://127.0.0.1:56777"),secret:"legacy-unused",sessionSecret:"staging-placeholder",sessionSecretHeader:"x-farm-v2-shared-secret"};
  Fetch=async (url,opt)=>{
    const data=JSON.parse(opt.body);assert.equal(data.launchToken,launchToken);
    assert.equal(opt.headers["x-farm-v2-shared-secret"],authConfig.sessionSecret);
    assert.equal(opt.headers["x-replit-shared-secret"],undefined);
    assert.equal(opt.redirect,"error");assert.equal(opt.cache,"no-store");assert.equal(opt.method,"POST");
    calls.push({route:url.pathname,data});
    return handler(url.pathname,data);
  };
}
const ok=x=>({ok:true,json:async()=>x});
const normal=(route,data,n=80)=>route.endsWith("/identity")?ok({userId:actor,appId})
  : data.targetId?ok({allowed:true,targetPaidCrystals:data.targetId===uid(10)?999:998}):ok(raw(n));
(async()=>{
  bind(normal);
  const input={actorId:actor,launchToken};
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,{}),bad);
  await assert.rejects(bridge.readFriendBatchStageCoreRoster({...input,launchToken:"bad"},env),bad);
  authConfig.base=new URL("https://example.invalid");
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);
  assert.equal(calls.length,0);
  bind(normal);
  const roster=await bridge.readFriendBatchStageCoreRoster(input,env);
  assert.equal(roster.friends.length,80);
  assert.deepEqual(roster.friends.slice(0,2),[{id:uid(10),farmerEligible:true},{id:uid(11),farmerEligible:false}]);
  assert.equal(calls.filter(x=>x.data.targetId).length,80);
  assert.equal(calls.filter(x=>x.route.endsWith("/friends")&&!x.data.targetId).length,2);
  assert.ok(calls.every(x=>!Object.hasOwn(x.data,"actorId")&&!Object.hasOwn(x.data,"userId")));
  assert.equal(makeBorrowAllPlan({actorId:actor,requestId:uid(2),now:Date.now(),verifiedRoster:verifyFriendBatchUnlock(roster,actor,"BORROW")}).targets.length,80);
  for(const n of [29,30,49,50]) {
    bind((r,d)=>normal(r,d,n));
    const exact=await bridge.readFriendBatchStageCoreRoster(input,env);
    for(const [kind,min] of [["ASSIST",30],["BORROW",50]]) {
      if(n<min)assert.throws(()=>verifyFriendBatchUnlock(exact,actor,kind),{message:"FRIEND_BATCH_LOCKED"});
      else assert.equal(verifyFriendBatchUnlock(exact,actor,kind),exact);
    }
  }
  bind(()=>ok({userId:uid(55),appId}));
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);assert.equal(calls.length,1);
  bind((r,d)=>r.endsWith("/identity")?normal(r,d):ok({allowed:true,friends:[{id:uid(3),farmerEligible:true}]}));
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);assert.equal(calls.length,2);
  bind((r,d)=>d.targetId===uid(12)?ok({allowed:true,targetPaidCrystals:null}):normal(r,d));
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);
  bind((r,d)=>d.targetId===uid(12)?{ok:false}:normal(r,d));
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);
  let reads=0;
  bind((r,d)=>r.endsWith("/identity")||d.targetId?normal(r,d):ok(raw(reads++?49:50)));
  await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);
  for(const friends of [[{id:actor}],[{id:uid(7)},{id:uid(7)}],[{id:uid(7),paidFields:[true]}]]) {
    bind((r,d)=>r.endsWith("/identity")?normal(r,d):ok({friends}));
    await assert.rejects(bridge.readFriendBatchStageCoreRoster(input,env),bad);
  }
  console.log("PASS: checked-in Core transport shape, 80 roster, 30/50, mismatched identity, stale/forged roster and refusal without authority; no calls to Core.");
})().catch(e=>{console.error(e);process.exitCode=1});
