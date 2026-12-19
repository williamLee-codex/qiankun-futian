"use strict";
const assert=require("node:assert/strict");
const {Client}=require(process.env.TERRACE_PG_MODULE);
const {setTimeout:pause}=require("node:timers/promises");
const port=Number(process.argv[2]);
if(!Number.isInteger(port)||port<=1024||port>65535)throw Error("Need disposable PostgreSQL port");
const db=()=>new Client({host:"127.0.0.1",port,user:"postgres",database:"postgres",connectionTimeoutMillis:3000});
const [writer,settler,observer]=[db(),db(),db()];
const team="de330000-0000-4000-8000-000000000001",actor="ae330000-0000-4000-8000-000000000001";
const w="2027-03-15", start="2027-03-15 08:01+08", last="2027-03-22 04:59:59+08", cutoff="2027-03-22 05:00+08";
const q=async(c,s,a=[])=>(await c.query(s,a)).rows[0].v;
async function main(){
 await Promise.all([writer,settler,observer].map(c=>c.connect()));
 await Promise.all([writer,settler,observer].map(c=>c.query("SET farm_v2.terrace_isolated='synthetic-proof-only';SET terrace_chest.qa='disposable';SET lock_timeout='8s';SET statement_timeout='18s'")));
 await observer.query("SELECT terrace_tap_qa.team_proof_fixture($1,$2,$3,$4,true)",[team,actor,w,start]);
 await writer.query("BEGIN");
 const commitLast=await q(writer,"SELECT terrace_tap_qa.perform_authoritative_power($1,$2,$3,gen_random_uuid(),1,1,'manual',$4) v",[team,w,actor,last]);
 assert.deepEqual([commitLast.status,commitLast.dealt],['ok',30]);
 const closing=q(settler,"SELECT farm_v2_terrace.terrace_rank_settle_at($1,$2) v",[w,cutoff]);
 closing.catch(()=>{});
 let blocked=false;
 for(let i=0;i<100;i++){
   const holders=await q(observer,"SELECT pg_blocking_pids($1) v",[settler.processID]);
   if(holders.includes(writer.processID)){blocked=true; break;}
   await pause(20);
 }
 assert.equal(blocked,true,"settlement must wait for the last valid in-flight hit");
 await writer.query("COMMIT");
 assert.deepEqual((await closing).mode,"spirit_effective_damage_test");
 const frozen=await q(observer,"SELECT farm_v2_terrace.terrace_rank_read_at($1,'team',$2,$3) v",[actor,w,cutoff]);
 assert.deepEqual([frozen.settled,frozen.rows[0].score],[true,30]);
 const after=await q(writer,"SELECT terrace_tap_qa.perform_authoritative_power($1,$2,$3,gen_random_uuid(),1,2,'manual',$4) v",[team,w,actor,cutoff]);
 assert.equal(after.status,"weekly_closed");
 const opened=await q(observer,"SELECT farm_v2_terrace.terrace_rank_read_at($1,'team',$2,$3) v",[actor,"2027-03-22",cutoff]);
 assert.equal(opened.status,"not_open");
 console.log("PASS team settlement blocked on last pre-cutoff hit, froze its score once, rejected cutoff hit, and kept next week closed until 08:00");
}
main().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>Promise.allSettled([writer,settler,observer].map(c=>c.end())));
