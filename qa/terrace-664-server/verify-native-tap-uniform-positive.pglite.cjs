const fs=require('node:fs'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);const t02=process.argv[3]==='--t02',auto=process.argv[3]==='--auto',captainHttp=process.argv[3]==='--manual-http-captain',manualHttp=captainHttp||process.argv[3]==='--manual-http';const read=p=>fs.readFileSync(p,'utf8');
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
 if(auto||manualHttp){
  await d.exec("create table core.wallets(id uuid primary key,user_id uuid);create table core.wallet_ledgers(id uuid primary key default gen_random_uuid(),wallet_id uuid,currency_type text,entry_type text,amount bigint);");
  await d.exec(read(m+'0125_farm_v2_paid_auth_identity.sql')+read(m+'0143_dual_crystal_pools.sql'));
  for(const x of ['0017_farm_v2_terrace_auto_hunt_purchase','0019_farm_v2_terrace_native_auto_hunt_opt_in','terrace-native-auto-paid-qualification'])
   await d.exec(read(c+x+'.candidate.sql'));
  await d.exec(read('qa/terrace-fixed-preview/auto-hunt-daily-clock.sql'));
 }
 for(const x of ['terrace-native-friend-power-source','terrace-native-primary-core-permit','terrace-native-locked-base-power','terrace-native-primary-effect-resolver','terrace-native-uniform-dig-pool']) await d.exec(read(c+x+'.candidate.sql'));
 if(auto||manualHttp) await d.exec(read(c+'terrace-shared-primary-entry.candidate.sql'));
 if(manualHttp) await d.exec(read(c+'terrace-native-manual-runtime-grant.candidate.sql'));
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
 if(manualHttp){
  if(captainHttp)await d.exec("update farm_v2_terrace.team_seats_v1 set role='captain',role_ordinal=1 where occupant_id is not null");
  const path=require('node:path');
  const modules=process.argv[4], express=require(path.join(modules,'express')), ts=require(path.join(modules,'typescript'));
  require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
  const route=path.resolve('artifacts/api-server/src/routes');
  const {mountFarmTerraceGridWrites}=require(path.join(route,'farm-v2-terrace-grid-writes.ts'));
  const {createManualTerraceTap}=require(path.join(route,'farm-v2-terrace-manual-tap.ts'));
  const endpoint='/farm/v2/terrace/grid/tap';
  const app=express();app.use(express.json());
  // Start at verified-Farm-session boundary. No live login service or credentials.
  app.use((req,res,next)=>{if(req.get('authorization')==='Bearer fixture-launch'){
   res.locals.authenticatedUserId=a;res.locals.authenticatedAppId='qiankun-futian';res.locals.launchToken='fixture-launch';
  }next()});
  let context,authorityCalls=0;
  const run=createManualTerraceTap({
   authorize:async(input,fn)=>{
    assert.deepEqual(input,{userId:a,requestId:'real-tap',launchToken:'fixture-launch',action:'POST:/farm/v2/terrace/grid/tap'});
    authorityCalls++;context={userId:a,operationId:o};try{return await fn()}finally{context=undefined}
   },
   authority:()=>context,
   query:async(sql,bind)=>{
    await d.exec('begin; set local session authorization farm_v2_runtime');
    try{const result=await d.query(sql,bind);await d.exec('commit');return result}
    catch(e){console.error(e.message);await d.exec('rollback');throw e}
    finally{await d.exec('set session authorization postgres')}
   }
  });
  mountFarmTerraceGridWrites(app,async()=>{throw Error('legacy provider called')},run);
  for(const k of ['FARM_V2_TERRACE_GRID_664_ENABLED','FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED'])process.env[k]='1';
  const server=app.listen(0,'127.0.0.1');
  try{
   await new Promise((res,rej)=>{server.once('listening',res);server.once('error',rej)});
   const address=server.address();
   const call=async(token='fixture-launch',request={requestId:'real-tap',scope:{teamId:t,week:w,layer:1},slot,auto:false})=>{
    const reply=await fetch('http://127.0.0.1:'+address.port+endpoint,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','x-request-id':request.requestId},body:JSON.stringify(request)});
    return [reply.status,await reply.json()];
   };
   assert.equal((await call())[0],404);
   process.env.FARM_V2_TERRACE_MANUAL_PRIMARY_ENABLED='1';
   assert.equal((await call('wrong'))[0],403);
   assert.equal(authorityCalls,0);
   assert.equal((await call())[0],503);
   await d.exec('update farm_v2_terrace.manual_primary_control_v1 set enabled=true');
   const [status,r]=await call();assert.equal(status,200);assert.equal(r.status,'ok');assert.equal(r.event,null);
   assert.equal(r.quota.stamp_remaining,2);assert.equal(r.quota.assist_remaining,captainHttp?3:0); assert.equal(r.quota.remaining,captainHttp?5:2);
   assert.deepEqual(await call(),[200,r]);
   const effects=(await d.query(`select (select count(*)::int from farm_v2_terrace.mutation_receipts_v1) receipts,
       (select count(*)::int from terrace_chest.native_tap_links_v1) chest,
       (select count(*)::int from farm_v2_terrace.native_event_interactions_v1) events,
       (select mark_taps::int from farm_v2_terrace.live_seat_day_v1) used,
       (select zhu::int from public.farm_v2_terrace_fruit_grants) fruit`)).rows[0];
   assert.deepEqual(effects,{receipts:1,chest:1,events:0,used:1,fruit:6});
   console.log('MANUAL_HTTP_RESTRICTED_SQL_NO_EVENT_REPLAY_OK',captainHttp?'captain 6':'member 3');return;
  }finally{await new Promise(res=>server.close(res))}
 }
 if(auto){
  const clock=(await d.query('select week::text,day::text,reached from farm_v2_terrace.auto_hunt_daily_clock_v1(clock_timestamp())')).rows[0];
  assert.equal(clock.reached,true,'run the live-clock proof after the Taipei daily window opens');
  const batch=async(day=clock.day)=>(await d.query('select farm_v2_terrace.commit_paid_auto_tap_batch_v1($1,$2,$3,$4) r',[a,t,w,day])).rows[0].r;
  assert.equal((await batch()).status,'disabled');
  await d.exec("update farm_v2_terrace.auto_hunt_run_control_v1 set enabled=true");
  assert.equal((await batch()).status,'not_entitled');
  // Existing product purchase is just fixture setup: one real wallet grant and
  // established native one-time purchase, no change or duplicate commerce test.
  const grant=(await d.query("select public.core_wallet_apply_transaction($1,49,'crystal','credit','auto-proof-wallet','fixture_reward','auto-proof','fixture_reward',null) r",[a])).rows[0].r;
  assert.equal(grant.result_status,'created');
  const bought=(await d.query('select farm_v2_terrace.purchase_auto_hunt_entitlement_v1($1) r',[a])).rows[0].r;
  assert.equal(bought.status,'purchased');
  await d.exec('delete from public.farm_v2_authorization_attempt;delete from public.farm_v2_paid_operations;');
  // Ledger qualification distinct from charge balance, derived by actual Core.
  await d.query("insert into core.wallets select 'a4444444-4444-4444-8444-444444444444',id from core.users where auth_user_id=$1",[a]);
  await d.exec("insert into core.wallet_ledgers(wallet_id,currency_type,entry_type,amount) values('a4444444-4444-4444-8444-444444444444','paid_crystal','credit',999)");
  await d.query('insert into farm_v2_terrace.auto_hunt_team_opt_in_v1 select week,team_id,occupant_id,seated_at-interval \'1 second\',true,1 from farm_v2_terrace.team_seats_v1 where occupant_id=$1',[a]);
  assert.equal((await batch()).status,'not_enabled');
  await d.query('update farm_v2_terrace.auto_hunt_team_opt_in_v1 o set seated_at=s.seated_at from farm_v2_terrace.team_seats_v1 s where o.actor_id=$1 and s.occupant_id=o.actor_id',[a]);
  const yesterday=(await d.query('select ($1::date-1)::text as day',[clock.day])).rows[0].day;
  assert.equal((await batch(yesterday)).status,'not_due');
  // Exact same day checkpoint: one mark already used, no unused role assists
  // may be substituted for the two eligible scheduled primary hits.
  await d.query('insert into farm_v2_terrace.live_seat_day_v1 values($1,$2,1,$3,1,0)',[w,t,clock.day]);
  await d.exec("update farm_v2_terrace.auto_hunt_run_control_v1 set enabled=false");
  assert.equal((await batch()).status,'disabled');
  await d.exec("update farm_v2_terrace.auto_hunt_run_control_v1 set enabled=true");
  const result=await batch();
  assert.equal(result.status,'taps_settled');assert.equal(result.receipts.length,2);
  for(const h of result.receipts){assert.equal(h.kind,'mark');assert.equal(h.event,null);assert.equal(h.status,'ok')}
  assert.deepEqual((await batch()).receipts,result.receipts);
  const proof=(await d.query(`select (select count(*)::int from farm_v2_terrace.auto_hunt_native_tap_batches_v1) batch,
   (select count(*)::int from farm_v2_terrace.mutation_receipts_v1 where operation='tap') taps,
   (select count(*)::int from terrace_chest.native_tap_links_v1) chest,
   (select count(*)::int from farm_v2_terrace.native_event_interactions_v1) events,
   (select mark_taps::int from farm_v2_terrace.live_seat_day_v1) marks,
   (select assist_taps::int from farm_v2_terrace.live_seat_day_v1) assists,
   (select zhu::int from public.farm_v2_terrace_fruit_grants) fruit,
   (select count(*)::int from public.farm_v2_paid_operations) manual_permits`)).rows[0];
  assert.deepEqual(proof,{batch:1,taps:2,chest:2,events:0,marks:3,assists:0,fruit:6,manual_permits:0});
  console.log('ACTUAL_NATIVE_AUTO_REMAINING_TAPS_AUTH_RECEIPTS_NO_EVENTS_OK');
  return;
 }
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
 }finally{await d.close()}})().catch(e=>{console.error(e.message,e.detail,e.where,e.position,e.query?.slice(0,220));process.exitCode=1});
