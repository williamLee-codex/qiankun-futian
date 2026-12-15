"use strict";
const assert=require("node:assert/strict");
const {Client}=require(process.env.TERRACE_PG_MODULE);
const {setTimeout:sleep}=require("node:timers/promises");
const port=Number(process.argv[2]);
if(!Number.isInteger(port)||port<=1024||port>65535)throw Error("Need disposable local port");
const db=()=>new Client({host:"127.0.0.1",port,user:"postgres",database:"postgres",connectionTimeoutMillis:3000});
const [one,two,observer]=[db(),db(),db()];
const team="4c540000-0000-4000-8000-000000000001", a="5c540000-0000-4000-8000-000000000001", b="5c540000-0000-4000-8000-000000000002";
const w="2027-01-04", at="2027-01-04 08:02+08";
const strike=async (c,actor,key)=>(await c.query("SELECT terrace_tap_qa.perform_ordinary_seat($1,$2,$3,$4,12,110,'manual',120,0,$5) v",[team,w,actor,key,at])).rows[0].v;
async function go(){
 await Promise.all([one,two,observer].map(c=>c.connect()));
 await Promise.all([one,two,observer].map(c=>c.query("SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'; SET lock_timeout='12s'; SET statement_timeout='25s'")));
 await Promise.all([one,two].map(c=>c.query("SET ROLE terrace_tap_worker_qa; BEGIN")));
 let queued;
 try{
  const key="6c540000-0000-4000-8000-000000000001";
  const first=await strike(one,a,key);
  assert.deepEqual([first.status,first.layer_cleared,first.water_gate_open,first.buzhou_open,first.next_layer],["ok",true,true,true,13]);
  queued=strike(two,b,"6c540000-0000-4000-8000-000000000002");queued.catch(()=>{});
  let overlap=false;
  for(let n=0;n<80;n++){
   const r=await observer.query("SELECT pg_blocking_pids($1) p",[two.processID]);
   if(r.rows[0].p.includes(one.processID)){overlap=true;break;} await sleep(20);
  }
  assert.equal(overlap,true,"genuine last-tile race not observed");
  await one.query("COMMIT");
  assert.equal((await queued).status,"buzhou_only");
  await two.query("COMMIT");
  const q=await observer.query("SELECT (SELECT count(*)::int FROM farm_v2_terrace.layer_clears WHERE team_id=$1 AND week_key=$2 AND layer=12) gates,(SELECT count(*)::int FROM farm_v2_terrace.base_fruit_grants WHERE team_id=$1 AND week_key=$2 AND layer=12) fruits,(SELECT count(*)::int FROM terrace_chest.awards WHERE owner_id IN($3,$4)) boxes,(SELECT count(*)::int FROM terrace_tap_qa.ordinary_seat_receipt WHERE team_id=$1 AND week_key=$2) hits",[team,w,a,b]);
  assert.deepEqual(q.rows[0],{gates:1,fruits:2,boxes:1,hits:1});
  assert.deepEqual(await strike(one,a,key),first);
  console.log("PASS last tile native lock race: one gate, one fruit credit per eligible member, one ordinary tap/chest; no automatic Buzhou strike.");
 }catch(e){
  await one.query("ROLLBACK").catch(()=>{});await queued?.catch(()=>{});await two.query("ROLLBACK").catch(()=>{});throw e;
 }
}
go().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(()=>Promise.allSettled([one,two,observer].map(c=>c.end())));
