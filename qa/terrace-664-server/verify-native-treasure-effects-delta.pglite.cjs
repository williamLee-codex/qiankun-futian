const fs=require('node:fs'), cp=require('node:child_process'), assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const path='lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql';
const approved=cp.execFileSync('git',['show','a1c9a92b:'+path],{encoding:'utf8'});
assert.equal(fs.readFileSync(path,'utf8').replace(/\r\n/g,'\n'),approved);
const baseline=fs.readFileSync('lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql','utf8');
const ddl=baseline.slice(baseline.indexOf('CREATE TABLE'),baseline.indexOf('CREATE OR REPLACE FUNCTION'));
const actor='11111111-1111-4111-8111-111111111111';
(async()=>{const d=new PGlite();try{
 await d.exec('create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;'+ddl);
 assert.equal((await d.query("select to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') as fn")).rows[0].fn,null);
 await d.exec(approved);
 const at=ts=>d.query('select public.farm_v2_terrace_treasure_effects_at($1,$2) effects',[actor,ts]).then(x=>x.rows[0].effects);
 await d.query("insert into public.farm_v2_terrace_treasure_ownership values ($1,'01','2026-12-14 08:00+08'), ($1,'05','2026-12-14 08:00+08')",[actor]);
 await d.query("insert into public.farm_v2_terrace_treasure_edits(user_id,request_id,slot,piece,effective_at,receipt) values ($1,gen_random_uuid(),1,'01','2026-12-14 08:05+08','{}'), ($1,gen_random_uuid(),1,'05','2026-12-14 08:10+08','{}')",[actor]);
 const pre=await at('2026-12-14 08:04+08'); const first=await at('2026-12-14 08:05+08');const later=await at('2026-12-14 08:10+08');
 assert.equal(pre.zhuguo_bonus_bps,0);assert.equal(first.zhuguo_bonus_bps,500);assert.equal(first.double_damage_chance_bps,0);
 assert.equal(later.zhuguo_bonus_bps,0);assert.equal(later.double_damage_chance_bps,1000);
 const acl=await d.query("select has_function_privilege('farm_v2_runtime','public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)','EXECUTE') allowed");
 assert.equal(acl.rows[0].allowed,false);console.log('NATIVE_TREASURE_EFFECTS_AS_OF_DELTA_OK');
 }finally{await d.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
