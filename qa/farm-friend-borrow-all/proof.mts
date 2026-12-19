import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Pool} from "pg";
import {makeBorrowAllPlan} from "../../artifacts/api-server/src/lib/farm-v2-borrow-all.ts";
import {makeQaBorrowAllJournal,runJournaledBorrowAll} from "../../artifacts/api-server/src/lib/farm-v2-borrow-all-journal.ts";

const url=new URL(process.env.FARM_BORROW_ALL_LOCAL_QA_URL!);
assert.equal(url.hostname,"127.0.0.1");
assert.equal(url.pathname,"/farm_v2_friend_one_click");
assert.ok(url.port);
assert.equal(url.search,"");
assert.equal(url.hash,"");
const pool=new Pool({connectionString:url.toString()});
const journal=makeQaBorrowAllJournal((text,values)=>pool.query(text,[...values]));
const uid=(i:number)=>"10000000-0000-4000-8000-"+String(i).padStart(12,"0");
const actor=uid(1),a=uid(2),b=uid(3),c=uid(4),requestId=uid(5),otherRequestId=uid(6);
const now=Date.parse("2026-12-16T08:00:00+08:00");
const roster=(actorId:string,ids:string[])=>({ownerId:actorId,allowed:true,friends:ids.map(id=>({id,farmerEligible:false}))});
const sql=await readFile(new URL("./journal.sql",import.meta.url),"utf8");
try {
 const conn=await pool.connect();
 try{
  await assert.rejects(conn.query(sql),/DISPOSABLE_ONLY/);
  await conn.query("ROLLBACK");
  await conn.query("set farm_v2.friend_borrow_all_qa='disposable'");
  await conn.query(sql);
 }finally{conn.release();}
 const x=makeBorrowAllPlan({actorId:actor,requestId,now,verifiedRoster:roster(actor,[a,b])});
 const y=makeBorrowAllPlan({actorId:actor,requestId,now,verifiedRoster:roster(actor,[b,c])});
 const [one,two]=await Promise.all([journal.putPlan(x),journal.putPlan(y)]);
 assert.deepEqual(one,two);
 assert.deepEqual(one.plan,x.targets[0].targetId===one.plan.targets[0].targetId?x:y);
 assert.equal(await journal.read(a,requestId),null);
 const [r,s]=await Promise.all([
   journal.seal(actor,requestId,{status:"complete",successful:2,skipped:0,pending:0}),
   journal.seal(actor,requestId,{status:"complete",successful:1,skipped:1,pending:0}),
 ]);
 assert.deepEqual(r,s);
 await assert.rejects(pool.query("update farm_v2_borrow_all_qa.batches set receipt=receipt"),/IMMUTABLE/);
 await assert.rejects(pool.query("delete from farm_v2_borrow_all_qa.batches"),/IMMUTABLE/);
 await pool.query("create role farm_v2_borrow_all_probe nologin");
 const untrusted=await pool.connect();
 try{
  await untrusted.query("set role farm_v2_borrow_all_probe");
  await assert.rejects(untrusted.query("select * from farm_v2_borrow_all_qa.batches"),/permission denied/);
 }finally{await untrusted.query("reset role");untrusted.release();}
 const next={actorId:actor,requestId:otherRequestId,now:()=>now,journal};
 let lost=true,loads=0;
 const keys=new Map<string,string>();
 const borrow=async (input:{targetId:string;requestId:string})=>{
  keys.set(input.requestId,input.targetId);
  if(lost){lost=false;throw Error("UNCONFIRMED");}
  return {successful:true,landIds:[2]};
 };
 const pending=await runJournaledBorrowAll({...next,borrow,loadRoster:async()=>{loads++;return roster(actor,[a,b]);}});
 assert.equal(pending.status,"pending");
 const complete=await runJournaledBorrowAll({...next,borrow,loadRoster:async()=>{loads++;return roster(actor,[c]);}});
 assert.equal(complete.successful,2);
 assert.equal(loads,1);
 assert.deepEqual(new Set(keys.values()),new Set([a,b]));
 assert.equal(keys.size,2);
 assert.deepEqual(await runJournaledBorrowAll({...next,now:()=>now+86400000,
   borrow:async()=>{throw Error("REPLAY_MUST_NOT_WRITE");},loadRoster:async()=>{throw Error("REPLAY_MUST_NOT_REFETCH");}}),complete);
 console.log("PASS: guarded local install, competing roster and receipt writers, cross-actor isolation, public denial, immutable replay across 05:00, uncertain resume with original roster");
} finally{await pool.end();}
