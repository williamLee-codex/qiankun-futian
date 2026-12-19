import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const raw=await readFile(new URL("./farm-v2-friend-recovery-operator.ts",import.meta.url),"utf8");
const text=stripTypeScriptTypes(raw.replace(/^import .*;\r?$/gm,"")).replace("export function","function");
const build=new Function(text+";return farmFriendRecoveryOperatorEndpoint")();
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const callerGrant="frg1."+"a".repeat(43);
const operationId=id(7), operatorId=id(8), permits=[{userId:id(1),operationId},{userId:id(2),operationId:id(9)}];
for(const mode of ["happy","disabled","player-auth","unknown-pair","invalid-provider","missing-grant","bad-grant","mismatched-actor-claim","wrong-half","end-timeout","cancel","extra-field"])test(mode,async()=>{
 let calls=0,recovery=0,ends=0;
 const api=build({enabled:()=>mode!=="disabled",
  connection:()=>({base:new URL("https://example.com"),sessionSecret:"test-only",sessionSecretHeader:"x-farm-v2-shared-secret"}),
  async lookup(op){assert.equal(op,operationId);return mode==="unknown-pair"?null:permits;},
  async fetch(url,o){
   assert.equal(url.origin,"https://example.com");
   assert.equal(o.headers["x-farm-v2-shared-secret"],"test-only");
   calls++;
   const p=JSON.parse(o.body);
   assert.equal(p.operationId,operationId);
   if(url.pathname.endsWith("/authorize")){
    assert.deepEqual(p.permits,permits);
    assert.ok(!Object.hasOwn(o.headers,"x-farm-friend-recovery-grant"));
    if(mode==="player-auth")return Response.json({}, {status:403});
    if(mode==="invalid-provider")return Response.json([]);
    const granted=mode==="mismatched-actor-claim"?[{...permits[0],userId:id(4)},permits[1]]:permits;
    return Response.json({operatorId,operationId,appId:"qiankun-futian",scope:"farm.friend.batch.recover",permits:granted,...(mode==="missing-grant"?{}:{recoveryGrant:mode==="bad-grant"?"invalid":callerGrant})});
   }
   ends++;
   assert.equal(o.headers["x-farm-friend-recovery-grant"],callerGrant);
   if(mode==="end-timeout")throw Error("synthetic lost ACK");
   return Response.json({operationId,settled:true,userId:p.userId,permitId:p.permitId});
  },
  recover(deps){return async(req,p)=>{
   recovery++;assert.deepEqual(await deps.authenticate(req),{id:operatorId,appId:"qiankun-futian",scope:"farm.friend.batch.recover"});
   assert.deepEqual(p,{operationId,evidence:"isolated evidence"});
   for(const permit of permits)await deps.core("farm_v2_end_paid_operation",{p_user_id:mode==="wrong-half"?id(3):permit.userId,p_operation_id:permit.operationId});
   return {state:"settled",outcome:"no-write"};
  }}
 });
 const cancel=new AbortController();
 if(mode==="cancel")cancel.abort();
 const body={operationId,evidence:"isolated evidence",...(mode==="extra-field"?{actorId:id(3)}:{})};
 const result=await api(new Request("https://example.org/private",{method:"POST",headers:{authorization:"Bearer opaque.fixture.token","content-type":"application/json"},body:JSON.stringify(body),signal:cancel.signal}));
 assert.equal(result.status,{happy:200,disabled:404,"player-auth":403,"unknown-pair":403,"invalid-provider":403,"missing-grant":403,"bad-grant":403,"mismatched-actor-claim":403,"wrong-half":503,"end-timeout":503,cancel:409,"extra-field":400}[mode]);
 assert.equal(recovery,["happy","wrong-half","end-timeout"].includes(mode)?1:0);
 assert.equal(ends,mode==="happy"?2:mode==="end-timeout"?1:0);
 if(["cancel","disabled","extra-field","unknown-pair"].includes(mode))assert.equal(calls,0);
 const response=await result.text(); assert.ok(!response.includes("token")&&!response.includes(callerGrant));
});
