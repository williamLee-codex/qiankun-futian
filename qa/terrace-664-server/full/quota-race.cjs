"use strict";
const assert=require("node:assert/strict");
const {Client}=require(process.env.TERRACE_PG_MODULE);
const {setTimeout:pause}=require("node:timers/promises");
const port=Number(process.argv[2]);
if(!Number.isInteger(port)||port<=1024||port>65535)throw Error("Need disposable local port");
const db=()=>new Client({host:"127.0.0.1",port,user:"postgres",database:"postgres",connectionTimeoutMillis:3000});
const [manual,automatic,inspector]=[db(),db(),db()];
const team="4c500000-0000-4000-8000-000000000001", actor="5c500000-0000-4000-8000-000000000001", week="2026-12-21", at="2026-12-21 08:01+08";
const run=async (c,i,mode,slot)=>(await c.query("SELECT terrace_tap_qa.perform_ordinary_seat($1,$2,$3,$4,1,$5,$6,120,0,$7) v",
 [team,week,actor,"6c500000-0000-4000-8000-00000000000"+i,slot,mode,at])).rows[0].v;
async function check(){
 await Promise.all([manual,automatic,inspector].map(c=>c.connect()));
 await Promise.all([manual,automatic,inspector].map(c=>c.query("SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'; SET lock_timeout='10s'; SET statement_timeout='20s'")));
 await Promise.all([manual,automatic].map(c=>c.query("SET ROLE terrace_tap_worker_qa; BEGIN")));
 let queued;
 try{
  const third=await run(manual,1,'manual',3);
  assert.deepEqual([third.status,third.kind,third.stamp_remaining,third.assist_remaining],['ok','mark',0,3]);
  queued=run(automatic,2,'auto',null);queued.catch(()=>{});
  let yes=false;
  for(let n=0;n<100;n++){
   const pids=(await inspector.query("SELECT pg_blocking_pids($1) ids",[automatic.processID])).rows[0].ids;
   if(pids.includes(manual.processID)){yes=true;break} await pause(20);
  }
  assert.equal(yes,true,"native concurrency not observed");
  await manual.query("COMMIT");
  assert.equal((await queued).status,'daily_limit');
  await automatic.query("COMMIT");
  assert.deepEqual(await run(manual,1,'manual',3),third);
  const info=(await inspector.query("SELECT stamp_hits,assist_hits,(SELECT count(*)::int FROM terrace_chest.awards WHERE owner_id=$1) awards FROM farm_v2_terrace.law_seat_day WHERE team_id=$2 AND week_key=$3 AND seat_no=1 AND day_key=$3",[actor,team,week])).rows[0];
  assert.deepEqual(info,{stamp_hits:3,assist_hits:0,awards:3});
  const assist=await run(manual,3,'manual',4);
  assert.deepEqual([assist.status,assist.kind,assist.marks,assist.personal_points,assist.assist_remaining],['ok','assist',0,0,2]);
  console.log("PASS independent ordinary manual/auto live sessions compete for last mark hit: one mark and one box; auto cannot spend officer assists; manual assist works.");
 }catch(e){
  await manual.query("ROLLBACK").catch(()=>{});
  await queued?.catch(()=>{});await automatic.query("ROLLBACK").catch(()=>{});throw e;
 }
}
check().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>Promise.allSettled([manual,automatic,inspector].map(c=>c.end())));
