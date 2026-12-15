"use strict";
const assert=require("node:assert/strict");
const {Client}=require(process.env.TERRACE_PG_MODULE);
const {setTimeout:wait}=require("node:timers/promises");
const port=Number(process.argv[2]);
if(!Number.isInteger(port)||port<1024||port>=65536)throw Error("A disposable internal port is required");
const clients=Array.from({length:3},()=>new Client({host:"127.0.0.1",port,user:"postgres",database:"postgres",connectionTimeoutMillis:3000}));
const [one,two,observer]=clients;
const take=(q)=>q.rows[0]?.v;
const pad=(i)=>String(i).padStart(12,"0");
const team=(i)=>"4c380000-0000-4000-8000-"+pad(i);
const actor=(i)=>"5c380000-0000-4000-8000-"+pad(i);
const req=(i)=>"6c380000-0000-4000-8000-"+pad(i);
const week="2026-12-14",time="2026-12-14 08:01:00+08";
const hit=(t,a,r,slot,base=100)=>[
 "SELECT terrace_tap_qa.perform_tap($1,$2,$3,$4,1,$5,'mark',$6,0,$7) v",
 [team(t),week,actor(a),req(r),slot,base,time]];
const open=(a,r,n)=>["SELECT terrace_tap_qa.open_into_farm($1,$2,'F',$3) v",[actor(a),req(r),n]];
const buzhou=(a,r)=>["SELECT terrace_tap_qa.perform_buzhou($1,$2,$3,$4,$5) v",[team(3),week,actor(a),req(r),time]];
const countDraws=async a=>take(await observer.query("SELECT coalesce((SELECT n FROM terrace_tap_qa.race_draws WHERE actor=$1),0) v",[actor(a)]));
const quantity=async a=>take(await observer.query("SELECT coalesce((SELECT quantity FROM public.farm_v2_consumable_balances WHERE user_id=$1 AND item_id='farm_tian_gong_t01'),0) v",[actor(a)]));
const frozen=()=>["SELECT terrace_rank_break_qa.close_week($1,$2) v",[week,"2026-12-21 05:00:00+08"]];

async function testRace(label,first,second,verify){
 await one.query("BEGIN");
 await two.query("BEGIN");
 let pending;
 try{
  const a=take(await one.query(...first));
  pending=two.query(...second);pending.catch(()=>{});
  let blocked=false,waitEvent;
  for(let i=0;i<80;i++){
   const r=await observer.query("SELECT pg_blocking_pids($1) p, (SELECT wait_event FROM pg_stat_activity WHERE pid=$1) e",[two.processID]);
   if(r.rows[0].p.includes(one.processID)){blocked=true;waitEvent=r.rows[0].e;break;}
   await wait(25);
  }
  assert.ok(blocked,label+" did not truly overlap");
  await one.query("COMMIT");
  const b=take(await pending);
  await two.query("COMMIT");
  await verify(a,b);
  console.log("PASS",label,"(independent sessions, blocked on "+waitEvent+")");
 }catch(e){
  await one.query("ROLLBACK").catch(()=>{});
  if(pending)await pending.catch(()=>{});
  await two.query("ROLLBACK").catch(()=>{});
  throw e;
 }
}
async function run(){
 await Promise.all(clients.map(c=>c.connect()));
 await Promise.all(clients.map(c=>c.query("SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'; SET lock_timeout='12s'; SET statement_timeout='20s'")));
 const fingerprint=take(await observer.query("SELECT jsonb_build_object('server',version(),'addr',host(inet_server_addr()),'database',current_database(),'recovery',pg_is_in_recovery()) v"));
 assert.equal(fingerprint.addr,"127.0.0.1");assert.equal(fingerprint.database,"postgres");assert.equal(fingerprint.recovery,false);
 assert.match(fingerprint.server,/PostgreSQL 17/);
 assert.equal(new Set(clients.map(c=>c.processID)).size,3);
 console.log("NATIVE",fingerprint.server.split(" on ")[0],", 3 distinct backend connections, loopback");
 await testRace("same tap request twice",hit(1,1,1,1),hit(1,1,1,1,150),async(a,b)=>{
  assert.deepEqual(a,b);assert.equal(a.personal_points,100);assert.equal(a.treasure.status,"awarded");assert.equal(await countDraws(1),1);
  assert.equal(take(await observer.query("SELECT hp v FROM terrace_spirit_qa.tile WHERE team_id=$1 AND week_key=$2 AND layer=1 AND slot=1",[team(1),week])),20);
 });
 await testRace("two owners strike one tile without overflow",hit(1,2,2,2),hit(1,3,3,2),async(a,b)=>{
  assert.deepEqual([a.dealt,b.dealt,a.personal_points,b.personal_points],[100,20,100,20]);
  assert.notEqual(a.treasure.chest_id,b.treasure.chest_id);assert.equal(await countDraws(2),1);assert.equal(await countDraws(3),1);
  const killed=take(await observer.query(...hit(1,4,4,2)));assert.equal(killed.status,"not_live_tile");assert.equal(await countDraws(4),0);
 });
 await testRace("two legal targets retain both committed hits",hit(2,4,5,1),hit(2,5,6,2),async(a,b)=>{
  assert.deepEqual([a.slot,b.slot,a.hp,b.hp],[1,2,20,20]);assert.equal(await countDraws(4),1);assert.equal(await countDraws(5),1);
 });
 await testRace("one open request retried from a separate session",open(1,7,1),open(1,7,1),async(a,b)=>{
  assert.deepEqual(a,b);assert.equal(a.items.length,1);assert.equal(await quantity(1),1);
 });
 await testRace("two independent requests compete for the last box",open(2,8,1),open(2,9,1),async(a,b)=>{
  assert.deepEqual([a.items.length,b.items.length],[1,0]);assert.equal(await quantity(2),1);
  assert.equal(take(await observer.query("SELECT count(*)::int v FROM public.farm_v2_consumable_ledger WHERE user_id=$1 AND source_type='farm_v2_terrace_chest_open'",[actor(2)])),1);
 });
 await testRace("Buzhou manual and auto share the same seat limit",buzhou(6,10),[
  "SELECT farm_v2_terrace.auto_hit_run_at($1,$2,$3,'[{\"layer\":13,\"slot\":1},{\"layer\":13,\"slot\":1}]',$4) v",[team(3),actor(6),week,time]
 ],async(a,b)=>{
  assert.equal(a.status,"ok");assert.equal(a.personal_points,0);assert.equal(a.team_points,0);assert.equal(b.applied,2);assert.equal(b.initial_remaining,2);
  assert.ok(b.hits.every(x=>x.team_points===0&&x.personal_points===0&&x.treasure.status==="awarded"));
  assert.equal(await countDraws(6),3);
  assert.equal(take(await observer.query(...buzhou(6,11))).status,"daily_limit");
  assert.equal(await countDraws(6),3);
 });
 await testRace("weekly snapshot waits for last in-flight score",hit(2,1,12,3),frozen(),async(a,b)=>{
  assert.equal(a.personal_points,100);assert.equal(b.status,"test_settled");assert.equal(b.awards_enabled,false);
  assert.equal(take(await observer.query("SELECT score::int v FROM terrace_rank_break_qa.rows WHERE week_key=$1 AND player=$2",[week,actor(1)])),200);
  await assert.rejects(observer.query(...hit(2,1,13,3)),/BREAK_WEEK_FROZEN/);
  assert.deepEqual(take(await observer.query(...frozen())),b);assert.equal(await countDraws(1),2);
  assert.equal(take(await observer.query("SELECT count(*)::int v FROM terrace_chest.awards WHERE source_kind='rank'")),0);
 });
 console.log("VERIFIED 7 real lock-contention cases; no remote database, actual paid operations, or deployment.");
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(()=>Promise.allSettled(clients.map(c=>c.end())));
