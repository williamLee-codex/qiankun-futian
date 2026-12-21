import assert from "node:assert/strict";
import {runFarmV2IdempotentMutation as mutate} from "../src/lib/farm-v2-idempotency";
import {attachRankEarnings, settledHarvestRank, writeFarmReceipt, readPublicFarmReceipt} from "../src/lib/farm-v2-rank-receipt";

const key="00000000-0000-4000-8000-000000000001";
const protocol={encode:writeFarmReceipt,decode:readPublicFarmReceipt};
const fixture:any={calls:[],row:null,fail:false,credits:0};
(globalThis as any).farmFixture=fixture;
const input={requestId:"qa-harvest",userId:key,action:"HARVEST:2"};
const plain=()=>({creditedQuantity:18});
async function execute() {
 fixture.working.credits++;
 return attachRankEarnings(plain(),[settledHarvestRank(key,input.requestId,1770000000000,"manual:2",2,18,3)]);
}
function reset(row:any=null){Object.assign(fixture,{calls:[],row,credits:0,fail:false})}
const recoveryRow=()=>({action:input.action,response:null,transactionState:"WALLET_APPLIED",walletTransaction:{command:{referenceId:"2:18"}}});
const status=()=>fixture.row?.transactionState;
const persist=()=>fixture.row?.response;

async function main(){
 delete process.env.FARM_V2_RANK_EARNINGS_CAPTURE;
 await mutate({...input,execute});
 assert.deepEqual(persist(),plain());
 assert(!fixture.calls.includes("fence"));
 reset();
 await mutate({...input,execute,receiptProtocol:protocol});
 assert.deepEqual(persist(),plain());assert(!fixture.calls.includes("fence"));
 process.env.FARM_V2_RANK_EARNINGS_CAPTURE="1";
 reset();
 await mutate({...input,execute});
 assert.deepEqual(persist(),plain());assert(!fixture.calls.includes("fence"));
 assert.deepEqual(await mutate({...input,execute}),plain());assert.equal(fixture.credits,1);
 reset();
 fixture.fail=true;
 await assert.rejects(mutate({...input,execute,receiptProtocol:protocol}),/fence failure/);
 assert.equal(fixture.row,null);assert.equal(fixture.credits,0);assert(!fixture.calls.includes("complete"));
 assert(fixture.calls.includes("rollback"));
 reset();
 assert.equal(JSON.stringify(await mutate({...input,execute,receiptProtocol:protocol})),JSON.stringify(plain()));
 assert.equal(persist()._farmRankEarningsV1[0].points,495);
 assert(fixture.calls.indexOf("fence")<fixture.calls.indexOf("complete"));
 assert.equal(fixture.credits,1);
 reset(recoveryRow());fixture.fail=true;
 await assert.rejects(mutate({...input,execute,recover:execute,receiptProtocol:protocol,isPermanentRecoveryError:()=>true}),/fence failure/);
 assert.equal(status(),"WALLET_APPLIED");assert.equal(fixture.credits,0);
 assert(!fixture.calls.includes("compensation"));
 reset(recoveryRow());
 const first=await mutate({...input,execute,recover:execute,receiptProtocol:protocol});
 assert.equal(JSON.stringify(first),JSON.stringify(plain()));
 assert.equal(status(),"COMPLETED");assert.equal(persist()._farmRankEarningsV1[0].points,495);
 assert(fixture.calls.indexOf("fence")<fixture.calls.indexOf("complete"));
 assert.deepEqual(await mutate({...input,execute,recover:execute,receiptProtocol:protocol}),plain());
 assert.equal(fixture.credits,1);assert.equal(fixture.calls.filter((x:string)=>x==="fence").length,1);
 const historical={...plain(),_farmRankEarningsV1:[123],_farmCultivationRankV1:{},_farmCollectionRankV1:{}};
 reset({action:input.action,response:historical,transactionState:"COMPLETED"});
 assert.deepEqual(await mutate({...input,execute,receiptProtocol:protocol}),plain());
 assert.deepEqual(await mutate({...input,execute}),historical);
 assert.equal(fixture.credits,0);assert(!fixture.calls.includes("fence"));
 reset(recoveryRow());
 await assert.rejects(mutate({...input,execute,recover:async()=>{throw Error("original failure")},receiptProtocol:protocol,isPermanentRecoveryError:()=>true}),/PERMANENT_MUTATION_RECOVERY_FAILURE/);
 assert(fixture.calls.includes("compensation"));
 reset({...recoveryRow(),action:"something else"});
 await assert.rejects(mutate({...input,execute,receiptProtocol:protocol}),/REQUEST_ID_ACTION_MISMATCH/);
 console.log("PASS optional receipt protocol: no protocol/default-off, normal and recovery rollback, fenced durable completion, historical replay sanitation, one credit, preserved compensation/failure codes.");
}
main().catch(e=>{console.error(e);process.exitCode=1});
