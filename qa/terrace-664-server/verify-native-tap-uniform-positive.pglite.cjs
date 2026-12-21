const fs=require('node:fs'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);const t02=process.argv[3]==='--t02';const read=p=>fs.readFileSync(p,'utf8');
const old=p=>cp.execFileSync('git',['show','a1c9a92b:'+p],{encoding:'utf8'});
const migration=(x,version='current')=>(version==='exact'?old:read)('deploy/farm-v2-api/migrations/terrace-'+x+'-v1-up.sql');
const c='docs/sql/candidates/', m='artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/';
const between=(s,from,to)=>s.slice(s.indexOf(from),s.indexOf(to));
const excerpt=(s,pattern)=>s.match(pattern)?.[0] ?? assert.fail('exact function missing');
(async()=>{const d=new PGlite();try{
 const authDDL="create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create schema core;create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);create function auth.uid() returns uuid language sql as 'select null::uuid';create table core.users(id uuid primary key,auth_user_id uuid,status text,deleted_at timestamptz);";
 const wallet=read(m+'0019_create_core_wallet_runtime.sql');
 const corePermit=read(m+'0127_farm_v2_paid_operation_authority.sql');
 const identity=excerpt(read(m+'0126_farm_v2_account_revocation.sql'),/CREATE OR REPLACE FUNCTION public\.farm_v2_identity_active[\s\S]*?\$fn\$;/);
 const verified=excerpt(read('artifacts/api-server/docs/sql/farm-v2-signin-production-install.sql'),/CREATE FUNCTION public\.farm_v2_resolve_verified_wallet_owner[\s\S]*?END; \$\$;/);
 const consumables=read('lib/db/migrations/0014_farm_v2_production_incremental.sql');
 const consumableDDL=['balances','ledger'].map(n=>excerpt(consumables,new RegExp('create table if not exists public[.]farm_v2_consumable_'+n+'[(][\\s\\S]*?\\n[)];','i'))).join('');
 const relationDDL="create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid,primary key(user_a_id,user_b_id));";
 const baseline=read('lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql');
 const fruit=read('lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql');
 await d.exec(authDDL+wallet+between(corePermit,'CREATE TABLE public.farm_v2_paid_operations','CREATE OR REPLACE FUNCTION')+
 identity+read('lib/db/migrations/0001_farm_v2_authority_reconciliation.sql')+read('lib/db/migrations/0002_farm_v2_game_baseline.sql')+verified+relationDDL+consumableDDL+
 excerpt(fruit,/CREATE TABLE IF NOT EXISTS public\.farm_v2_terrace_fruit_grants[\s\S]*?\n\);/)+
 between(baseline,'CREATE TABLE','CREATE OR REPLACE FUNCTION')+old('lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql'));
 for(const x of ['grid-read','team-seats','live-counters','private-tap-lock','mutation-receipts','personal-score-receipts','clock-safe-tap']) await d.exec(migration(x));
 for(const x of ['break-week-snapshot','seat-mark-law','native-chest-awards','native-chest-draw','native-chest-tap-source','private-gonggong','private-layer-fruit']) await d.exec(migration(x,'exact'));
 await d.exec('BEGIN;'+old('artifacts/api-server/docs/sql/farm-v2-terrace-dig-policy-private.sql')+'COMMIT;');
 if(t02){
  // Compose the catalog's validated v2 prerequisite on the fresh fixture's v1 bag;
  // the actual immutable native v3 migration then adds all twelve approved IDs.
  await d.exec("alter table public.farm_v2_consumable_balances drop constraint farm_v2_consumable_balances_item_id_check; alter table public.farm_v2_consumable_balances add constraint farm_v2_consumable_balances_item_id_v2_check check (item_id in ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade','earth_upgrade'))");
  await d.exec(migration('native-talisman-bag','exact'));
 }
 for(const x of ['private-mark-effects','private-amplification','private-primary-tap']) await d.exec(migration(x));
 await d.exec(migration('private-native-interaction','exact'));
 for(const x of ['terrace-native-friend-power-source','terrace-native-primary-core-permit','terrace-native-locked-base-power','terrace-native-primary-effect-resolver','terrace-native-uniform-dig-pool']) await d.exec(read(c+x+'.candidate.sql'));
 const uniform=await d.query("select n,idx,count(*)::int total from generate_series(3,5) n cross join generate_series(0,255) b cross join lateral (select farm_v2_terrace_sealed_private.uniform_talisman_index_v1(b,n) idx) v group by n,idx order by n,idx");
 for(const n of [3,4,5]) assert.deepEqual(uniform.rows.filter(x=>x.n===n&&x.idx!==null).map(x=>x.total),Array(n).fill(Math.floor(256/n)));
 await assert.rejects(d.exec('select farm_v2_terrace_sealed_private.require_dig_pool_v1()'),/POLICY_REQUIRED/);
 await d.exec("update farm_v2_terrace_sealed_private.talisman_pool_policy_v1 set enabled=true where version=20261221");
 assert.equal((await d.query('select farm_v2_terrace_sealed_private.require_dig_pool_v1() v')).rows[0].v,20261221);
 const terrain=JSON.parse(old('artifacts/qiankun-farm/src/game/v2/terrace664/terrain-664-v1.json'));
 const a='a1111111-1111-4111-8111-111111111111',t='a2222222-2222-4222-8222-222222222222';
 const o='a3333333-3333-4333-8333-333333333333',o2='a3333333-3333-4333-8333-333333333334';
 const w=(await d.query('select week::text from farm_v2_terrace.live_clock_v1(clock_timestamp())')).rows[0].week;
 await d.exec(`insert into auth.users(id) values('${a}');insert into core.users values(gen_random_uuid(),'${a}','active',null);
 insert into public.core_wallets(owner_id) values('${a}');
 insert into public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 values('${a}',clock_timestamp(),'{"historicallyUnlocked":[1],"firstUnlockedAt":{"1":0}}','{}','{}','{"owned":[]}','{}');
 insert into public.farm_v2_terrace.weeks_v1 values('${w}');`.replace('public.farm_v2_terrace','farm_v2_terrace'));
 await d.exec(`insert into farm_v2_terrace.team_weeks_v1 values('${w}','${t}');
 insert into farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
 values('${w}','${t}',1,'${a}',1,clock_timestamp());
 insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values
 ('${o}','${a}','real-tap','POST:/farm/v2/terrace/grid/tap','OPEN'),('${o2}','${a}','rollback-tap','POST:/farm/v2/terrace/grid/tap','OPEN');
 insert into public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state) values
 ('${o}','${a}','real-tap','POST:/farm/v2/terrace/grid/tap',0,'OPEN'),('${o2}','${a}','rollback-tap','POST:/farm/v2/terrace/grid/tap',0,'OPEN');`);
 const slot=terrain.layers[0].tiles.find(x=>x.waterEdge).slot;
 const tiles=[],geo=[];
 for(const l of terrain.layers){
  await d.query('insert into farm_v2_terrace.live_layers_v1(week,team_id,layer_no) values($1,$2,$3)',[w,t,l.layer]);
  for(const v of l.tiles){
   const hp=l.layer===1?(v.slot===slot?(t02?50:1):0):({soil:120,root:250,rock:400})[v.kind];
   tiles.push(`('${w}','${t}',${l.layer},${l.tiles.length},${v.slot},'${v.kind}',${hp})`);
   geo.push(`('${w}','${t}',${l.layer},${v.slot},${v.row},${v.col},${v.waterEdge})`);
  }
 }
 await d.exec('insert into farm_v2_terrace.live_tiles_v1 values'+tiles.join(',')+';insert into farm_v2_terrace.live_tile_geometry_v1 values'+geo.join(','));
 const tap=(key,lr,sl)=>`select farm_v2_terrace.commit_private_primary_tap_v1('${a}','${key}','${t}','${w}',${lr}::smallint,${sl}::smallint,false) r`;
 if(t02){
  // Activate authentic bag items through the native path; no prewritten effect receipts.
  await d.exec(`insert into public.farm_v2_consumable_balances(user_id,item_id,quantity) values
   ('${a}','farm_tian_gong_t02',1),('${a}','farm_tian_gong_t12',1);`);
  for(const [code,key] of [['T02','ready-t02'],['T12','ready-t12']]){
   const r=await d.query("select farm_v2_terrace.activate_native_mark_effect_v1($1,$2,$3,$4,1::smallint,$5) v",[a,key,t,w,code]);
   assert.equal(r.rows[0].v.status,'ok');
  }
  // Isolated only: select a deterministic seed whose third native draw procs T02.
  let chosen=null;
  for(let i=1;i<10;i++){
   const seed=i/10;
   await d.query('select setseed($1)',[seed]);
   const seq=(await d.query('select random() a,random() b,random() c')).rows[0];
   if(seq.c<0.5){chosen=seed;break}
  }
  assert.notEqual(chosen,null);await d.query('select setseed($1)',[chosen]);
  const hit=(await d.query(tap('real-tap',1,slot))).rows[0].r;
  assert.equal(hit.status,'ok');assert.equal(hit.slot,slot);assert.equal(hit.damage,50);
  assert.equal(hit.event,null);assert.equal(hit.quota.stamp_remaining,2);
  assert.deepEqual((await d.query(tap('real-tap',1,slot))).rows[0].r,hit);
  const [proof]=(await d.query(`select
   (select (result->>'extraDamageOnly')::int from farm_v2_terrace.native_mark_effect_uses_v1 where request_key='real-tap') extra,
   (select remaining from farm_v2_terrace.native_mark_effects_v1 where talisman='T02') t02,
   (select remaining from farm_v2_terrace.native_mark_effects_v1 where talisman='T12') t12,
   (select count(*)::int from farm_v2_terrace.mutation_receipts_v1 where operation='tap') taps,
   (select count(*)::int from terrace_chest.native_tap_links_v1) chest,
   (select count(*)::int from farm_v2_terrace.native_event_interactions_v1) events,
   (select harmony::int from farm_v2_terrace.live_team_scores_v1) harmony,
   (select effective_base_breaks::int from farm_v2_terrace.live_actor_team_scores_v1) breaks,
   (select mark_taps::int from farm_v2_terrace.live_seat_day_v1) quota,
   (select zhu::int from public.farm_v2_terrace_fruit_grants) fruit`)).rows;
  assert.equal(proof.extra,31);
  assert.deepEqual(proof,{extra:31,t02:2,t12:1,taps:1,chest:1,events:0,harmony:50,breaks:31,quota:1,fruit:6});
  console.log('ACTUAL_NATIVE_T02_SAME_TILE_SINGLE_CHARGE_LINK_AND_NO_EVENT_OK');
  return;
 }
 const hit=(await d.query(tap('real-tap',1,slot))).rows[0].r;
 assert.equal(hit.status,'ok');assert.equal(hit.damage,1);assert.equal(hit.cleared,true);assert.equal(hit.event,null);assert.equal(hit.quota.stamp_remaining,2);
 const replay=(await d.query(tap('real-tap',1,slot))).rows[0].r;assert.deepEqual(replay,hit);
 const get=()=>d.query("select (select count(*) from farm_v2_terrace.mutation_receipts_v1)::int receipts,(select count(*) from terrace_chest.native_tap_links_v1)::int chest,(select count(*) from public.farm_v2_terrace_fruit_grants)::int grants,(select count(*) from farm_v2_terrace.native_event_interactions_v1)::int events,(select zhu from public.farm_v2_terrace_fruit_grants) fruit,(select sum(barrier)::int from farm_v2_terrace.live_tiles_v1) hp,(select sum(mark_taps)::int from farm_v2_terrace.live_seat_day_v1) marks");
 const committed=(await get()).rows[0];assert.deepEqual({...committed,hp:0},{receipts:1,chest:1,grants:1,events:0,fruit:6,hp:0,marks:1});
 const next=terrain.layers[1].tiles.find(x=>x.waterEdge).slot;
 await d.exec('begin;');const pre=(await d.query(tap('rollback-tap',2,next))).rows[0].r;assert.equal(pre.status,'ok');
 await assert.rejects(d.exec("DO $$ BEGIN RAISE EXCEPTION 'injected'; END $$;"),/injected/);await d.exec('rollback;');
 assert.deepEqual((await get()).rows[0],committed);
 console.log('ACTUAL_NATIVE_TAP_AND_UNIFORM_SEALED_CHEST_FRUIT_REPLAY_ROLLBACK_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message,e.detail,e.where);process.exitCode=1});
