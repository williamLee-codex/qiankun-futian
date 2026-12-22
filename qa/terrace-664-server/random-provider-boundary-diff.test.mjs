import assert from "node:assert/strict";
import {pathToFileURL} from 'node:url';
const {makeClosedTerraceCoreProvider}=await import(pathToFileURL(process.env.LOCAL_CORE_PROVIDER_MODULE).href);
import {makeClosedTerraceFarmProvider} from "../../artifacts/api-server/src/lib/farm-v2-terrace-random-provider.candidate.mjs";
const uuid=n=>"00000000-0000-4000-8000-00000000000"+n;
const s={operationId:uuid(1),actorId:uuid(2),captainId:uuid(3),teamId:uuid(4),attemptId:uuid(5),
 requestId:"one-random-intent",week:"2026-12-21",captainSeatedAt:"2026-12-21T00:00:00Z"};
const c=uuid(6),calls=[];
let farmRefusal=null;
const query=async(sql,args)=>{
 calls.push({sql,args});
 const out=sql.includes("record_random")?"core_created":sql.includes("refuse_confirmed_random_pair_v1")?farmRefusal:{status:"native"};
 return {rows:[{result:out}]};
};
const original=calls.length;
await assert.rejects(makeClosedTerraceCoreProvider({query})(s,"reserve",{}),/CLOSED/);
await assert.rejects(makeClosedTerraceFarmProvider({withNativeTransaction:()=>assert.fail()})(s,"admit",{}),/CLOSED/);
const core=makeClosedTerraceCoreProvider({enabled:()=>true,readVerifiedFarmReceipt:async e=>e,query});
const farm=makeClosedTerraceFarmProvider({enabled:()=>true,readVerifiedCoreReceipt:async e=>e,withNativeTransaction:f=>f(query)});
await assert.rejects(core(s,"reserve",{...s,provider:"farm",action:"reserve",receipt:"reserve:"+uuid(2)}),/CLOSED/);
await assert.rejects(core(s,"refused",{...s,provider:"farm",action:"refused",coreReceipt:c,receipt:"timeout"}),/CLOSED/);
await assert.rejects(farm(s,"admit",{...s,provider:"core",status:"created",captainId:uuid(9),receipt:c}),/CLOSED/);
await assert.rejects(farm(s,"release",{...s,provider:"core",status:"created",receipt:c}),/CLOSED/);
assert.equal(calls.length,original);
await core(s,"reserve",{...s,provider:"farm",action:"reserve",receipt:"reserve:"+s.operationId});
await core(s,"admitted",{...s,provider:"farm",action:"admitted",receipt:"admit:"+s.operationId,coreReceipt:c});
await core(s,"refused",{...s,provider:"farm",action:"refused",receipt:"refuse:"+s.operationId+":captain_opted_out",coreReceipt:c});
assert.match(calls[0].sql,/ensure_friend/);
assert.deepEqual(calls[0].args,[s.operationId,s.actorId,s.captainId,s.teamId,s.week,s.captainSeatedAt,"reserve:"+s.operationId]);
assert.match(calls[1].sql,/confirm_admitted/);assert.match(calls[2].sql,/revert_created/);
await farm(s,"admit",{...s,provider:"core",status:"created",receipt:c});
assert.deepEqual(calls[3].args,[s.operationId,"core_create","core",c]);
assert.deepEqual(calls[4].args,[s.operationId,s.actorId,s.attemptId,c]);
await farm(s,"release",{...s,provider:"core",status:"reverted",receipt:c});
assert.deepEqual(calls[5].args,[s.operationId,"core_revert_created","core",c]);
assert.deepEqual(calls[6].args,[s.operationId,s.actorId,c]);
// New narrow coverage; production-native DB fixtures are not rerun here.
for(const reason of ["team_full","weekly_lane_full"]){
 await core(s,"refused",{...s,provider:"farm",action:"refused",receipt:"refuse:"+s.operationId+":"+reason,coreReceipt:c});
 assert.deepEqual(calls.at(-1).args,[s.operationId,c,"refuse:"+s.operationId+":"+reason]);
}
const existing={...s,provider:"core",status:"existing",receipt:c};
const releaseCount=()=>calls.filter(x=>x.sql.includes("release_refused_random_pair_v1")).length;
const before=releaseCount();
assert.equal(await farm(s,"release",existing),null,"an uncertain Farm outcome cannot release");
assert.equal(releaseCount(),before);
farmRefusal={status:"refused",operationId:s.operationId,receipt:"refuse:"+uuid(9)+":team_full"};
assert.equal(await farm(s,"release",existing),null,"a different operation's Farm proof cannot release");
assert.equal(releaseCount(),before);
farmRefusal={status:"refused",operationId:s.operationId,receipt:"refuse:"+s.operationId+":weekly_lane_full"};
await farm(s,"release",{...existing,farmReceipt:"forged"});
assert.deepEqual(calls.slice(-3).map(x=>x.args),[
 [s.operationId,"core_existing","core",c],
 [s.operationId,s.actorId,c],
 [s.operationId,s.actorId,farmRefusal.receipt]
]);
assert.equal(releaseCount(),before+1);
console.log("TERRACE_RANDOM_REFUSAL_AND_EXISTING_RELEASE_ABI_DIFF_PASS");
