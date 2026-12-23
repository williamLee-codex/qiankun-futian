'use strict';
const fs=require('node:fs'),cp=require('node:child_process'),assert=require('node:assert/strict'),path=require('node:path');
const {PGlite}=require(process.argv[2]);const root=process.argv[3];const read=(p,v='8b91079e')=>cp.execFileSync('git',['show',v+':'+p],{cwd:root,encoding:'utf8'});const old=p=>read(p,'a1c9a92b');const migration=(x,v='8b91079e')=>read('deploy/farm-v2-api/migrations/terrace-'+x+'-v1-up.sql',v);const m='artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/';const between=(s,from,to)=>s.slice(s.indexOf(from),s.indexOf(to));const excerpt=(s,pattern)=>s.match(pattern)?.[0]??assert.fail('exact source missing');
(async()=>{const d=new PGlite();try{
 const authDDL="create role anon;create role authenticated;create role service_role;create role farm_v2_runtime login;create schema auth;create schema core;create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);create function auth.uid() returns uuid language sql as 'select null::uuid';create table core.users(id uuid primary key,auth_user_id uuid,status text,deleted_at timestamptz);";
 const wallet=read(m+'0019_create_core_wallet_runtime.sql'),corePermit=read(m+'0127_farm_v2_paid_operation_authority.sql');const identity=excerpt(read(m+'0126_farm_v2_account_revocation.sql'),/CREATE OR REPLACE FUNCTION public\.farm_v2_identity_active[\s\S]*?\$fn\$;/);const verified=excerpt(read('artifacts/api-server/docs/sql/farm-v2-signin-production-install.sql'),/CREATE FUNCTION public\.farm_v2_resolve_verified_wallet_owner[\s\S]*?END; \$\$;/);const consumables=read('lib/db/migrations/0014_farm_v2_production_incremental.sql');const consumableDDL=['balances','ledger'].map(n=>excerpt(consumables,new RegExp('create table if not exists public[.]farm_v2_consumable_'+n+'[(][\\s\\S]*?\\n[)];','i'))).join('');const relationDDL="create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid,primary key(user_a_id,user_b_id));";const baseline=read('lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql'),fruit=read('lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql');
 await d.exec(authDDL+wallet+between(corePermit,'CREATE TABLE public.farm_v2_paid_operations','CREATE OR REPLACE FUNCTION')+identity+read('lib/db/migrations/0001_farm_v2_authority_reconciliation.sql')+read('lib/db/migrations/0002_farm_v2_game_baseline.sql')+verified+relationDDL+consumableDDL+excerpt(fruit,/CREATE TABLE IF NOT EXISTS public\.farm_v2_terrace_fruit_grants[\s\S]*?\n\);/)+between(baseline,'CREATE TABLE','CREATE OR REPLACE FUNCTION')+old('lib/db/migrations/0025_farm_v2_terrace_treasure_display_window.sql'));
 for(const x of ['grid-read','team-seats','live-counters','private-tap-lock','mutation-receipts','personal-score-receipts','clock-safe-tap'])await d.exec(migration(x));
 for(const x of ['break-week-snapshot','seat-mark-law','private-gonggong','private-layer-fruit'])await d.exec(migration(x,'a1c9a92'));
 await d.exec(migration('private-mark-effects'));await d.exec(old('lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql'));await d.exec(migration('sealed-team-grid','a1c9a92'));
 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-manual-release-closed-bundle.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));
 await d.exec(migration('private-damage-spells','a1c9a92b'));
 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-explicit-event-forward-closed.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));
 await d.exec("alter table public.farm_v2_consumable_balances drop constraint farm_v2_consumable_balances_item_id_check;alter table public.farm_v2_consumable_balances add constraint farm_v2_consumable_balances_item_id_v2_check check(item_id in ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade','earth_upgrade'))");
 await d.exec(migration('native-talisman-bag','59a59b7f')); await d.exec('update farm_v2_terrace.manual_primary_control_v1 set enabled=true');
 const exact=fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-event-formal-exact-forward.candidate.sql'),'utf8').replace(/\r\n/g,'\n'); await d.exec(between(exact,'CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_native_event_interaction_v1','DO $verify$'));
 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-native-talisman-formal-forward.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));

 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-gonggong-closed-native.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));
 const guarded=fs.readFileSync('C:/Users/willi/farm-terrace-guarded-0b1154442f3240f48f3ccb192698a6ba.sql','utf8');
 await d.exec(excerpt(guarded,/CREATE TABLE farm_v2_terrace\.ordinary_team_identity_v1 \([\s\S]*?\n\);/));
 await d.exec("ALTER TABLE farm_v2_terrace.ordinary_team_identity_v1 ENABLE ROW LEVEL SECURITY; REVOKE ALL ON farm_v2_terrace.ordinary_team_identity_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;");
 const base=read('docs/sql/candidates/terrace-native-live-grid-base.candidate.sql','58aa49f9');
 await d.exec(excerpt(base,/CREATE FUNCTION farm_v2_terrace\.read_native_grid_base_at_v1[\s\S]*?END \$read\$;/)+excerpt(base,/REVOKE ALL ON FUNCTION farm_v2_terrace\.read_native_grid_base_at_v1[\s\S]*?;/));
 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-native-gonggong-panel.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));

 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-native-talisman-panel.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));
 const layerDefs=(await d.query("select conname,pg_get_constraintdef(oid) def from pg_constraint where conrelid in ('farm_v2_terrace.native_event_fruit_v1'::regclass,'farm_v2_terrace.native_event_mark_settlements_v1'::regclass) and conname like '%layer_check'")).rows;
 console.log('LAYER_DEFS',layerDefs);
 await d.exec(fs.readFileSync(path.join(root,'docs/sql/candidates/terrace-stage13-talisman-exact-forward.candidate.sql'),'utf8').replace(/\r\n/g,'\n'));
 console.log('STAGE13_APPROVED_EXACT_INSTALL_OK');

 const clock=(await d.query('select week::text,day::text,weekly_closed from farm_v2_terrace.live_clock_v1(clock_timestamp())')).rows[0];assert.equal(clock.weekly_closed,false);
 const a=Array.from({length:6},(_,i)=>'a1111111-1111-4111-8111-'+String(111111111110+i).padStart(12,'0'));
 const t='a2222222-2222-4222-8222-222222222222', w=clock.week;
 await d.exec(`insert into farm_v2_terrace.weeks_v1(week) values('${w}');insert into farm_v2_terrace.team_weeks_v1(week,team_id) values('${w}','${t}');select farm_v2_terrace.seed_sealed_team_grid_v1('${w}'::date,'${t}'::uuid);`);
 for(let i=0;i<a.length;i++){const actor=a[i];await d.exec(`insert into auth.users(id) values('${actor}');insert into core.users values(gen_random_uuid(),'${actor}','active',null);insert into public.core_wallets(owner_id) values('${actor}');
 insert into public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state) values('${actor}',clock_timestamp(),'{"historicallyUnlocked":[1],"firstUnlockedAt":{"1":0}}','{}','{}','{"owned":[]}','{}');
 insert into farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal)
 values('${w}','${t}',${i===0?1:i+6},'${actor}',1,clock_timestamp(),'${i===0?'captain':'member'}',${i===0?1:'null'});`);}
 await d.exec(`insert into farm_v2_terrace.ordinary_team_identity_v1(team_id,creator_id,week,display_name,name_key,badge) values('${t}','${a[0]}','${w}','Test stage13','test-stage13',1);`);
 const actions={event:'POST:/farm/v2/terrace/grid/event',talisman:'POST:/farm/v2/terrace/grid/talisman'};
 async function permit(actor,key,action='event'){
  const op=(await d.query('select gen_random_uuid() id')).rows[0].id;
  await d.query("insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,$3,$4,'OPEN')",[op,actor,key,actions[action]]);
  await d.query("insert into public.farm_v2_paid_operations(id,user_id,request_id,action,qualification,state) values($1,$2,$3,$4,0,'OPEN')",[op,actor,key,actions[action]]);
  return op;
 }
 async function call(actor,op,key,layer=13,ambient='ambient-01'){
  await d.exec('set session authorization farm_v2_runtime');
  try{return(await d.query('select farm_v2_terrace.interact_with_authorization_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::smallint,$7::text) r',[actor,op,key,t,w,layer,ambient])).rows[0].r;}
  finally{await d.exec('set session authorization postgres')}
 }
 async function use(actor,op,key,id,layer=13){
  await d.exec('set session authorization farm_v2_runtime');
  try{return(await d.query("select farm_v2_terrace.commit_native_talisman_attempt_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::smallint,'talisman',$7::text,null) r",[actor,op,key,t,w,layer,id])).rows[0].r;}
  finally{await d.exec('set session authorization postgres')}
 }
 const ck=(await d.query("select conname from pg_constraint where conrelid='farm_v2_terrace.gonggong_control_v1'::regclass and pg_get_constraintdef(oid) like '%NOT enabled%'")).rows[0];assert(ck);
 await d.exec('alter table farm_v2_terrace.gonggong_control_v1 drop constraint "'+ck.conname+'";update farm_v2_terrace.gonggong_control_v1 set enabled=true;update farm_v2_terrace.native_event_control_v1 set enabled=true;update farm_v2_terrace.talisman_native_control_v1 set enabled=true;');
 const initialOp=await permit(a[0],'stage13-closed');assert.deepEqual(await call(a[0],initialOp,'stage13-closed'),{status:'wrong_layer'});
 // Stage 1 ordinary non-obstacle draw stays exactly the same and uses the original six-way map.
 const seek=async(pred)=>{for(let i=0;i<4000;i++){const v=-1+2*i/4000;await d.query('select setseed($1)',[v]);const q=(await d.query('select random() a,random() b,random() c')).rows[0];if(pred(q)){await d.query('select setseed($1)',[v]);return v;}}assert.fail('deterministic proof seed missing')};
 const tier=(x)=>x<.70?'none':x<.86?'initial':x<.94?'resonance':x<.98?'manifest':'descent';
 const code=(tt,i)=>tt+'-0'+(i+1);
 const before=await permit(a[5],'stage1-before');await seek(q=>tier(q.a)==='initial'&&Math.floor(q.b*6)===2);
 const r1=await call(a[5],before,'stage1-before',1);assert.equal(r1.status,'ok');assert.equal(r1.event.sprite_code,'initial-03');
 await d.exec("update farm_v2_terrace.live_tiles_v1 set barrier=0 where week='"+w+"' and team_id='"+t+"'");
 const exists=(await d.query('select count(*)::int n from farm_v2_terrace.live_gonggong_v1 where (week,team_id)=($1,$2)',[w,t])).rows[0].n;
 if(!exists)await d.query('insert into farm_v2_terrace.live_gonggong_v1 values($1,$2,false,0)',[w,t]);
 else await d.exec("update farm_v2_terrace.live_gonggong_v1 set is_open=false");
 assert.deepEqual(await call(a[0],initialOp,'stage13-closed'),{status:'closed'});
 await d.exec("update farm_v2_terrace.live_gonggong_v1 set is_open=true");
 const outputs=[];
 // Four real forced original blocked draws, each returns a genuine same-tier non-obstacle payout, not pending.
 for(const [i,tt] of ['initial','resonance','manifest','descent'].entries()){
  const excluded=tt==='initial'?3:0, actor=a[i], key='filtered-'+tt, op=await permit(actor,key);
  let expected;await seek(q=>{const j=Math.floor(q.c*5);if(tier(q.a)!==tt||Math.floor(q.b*6)!==excluded||j!==0)return false;expected=code(tt,j+Number(j>=excluded));return true;});
  const result=await call(actor,op,key);assert.equal(result.status,'ok');assert.equal(result.event.sprite_code,expected);
  assert.deepEqual(await call(actor,op,key),result);await assert.rejects(call(actor,op,key,13,'ambient-02'),/TERRACE_MUTATION_REQUEST_MISMATCH/);
  outputs.push({tier:tt,key,expected});
 }
 const actual=(await d.query("select (select count(*)::int from farm_v2_terrace.native_event_interactions_v1 where request_key like 'filtered-%') interactions,(select count(*)::int from farm_v2_terrace.mutation_receipts_v1 where layer=13 and request_key like 'filtered-%') receipts,(select count(*)::int from farm_v2_terrace.native_event_fruit_v1 where layer=13) fruit,(select count(*)::int from farm_v2_terrace.native_event_mark_settlements_v1 where layer=13) marks,(select count(*)::int from farm_v2_terrace.native_obstacle_event_v1) obstacles")).rows[0];
 assert.deepEqual(actual,{interactions:4,receipts:4,fruit:1,marks:3,obstacles:0});
 // T12 stage13 activate and same-transaction rollback of attempted fruit reward.
 const actor=a[4], spell='proof-T12', spellOp=await permit(actor,spell,'talisman');
 await d.query("insert into public.farm_v2_consumable_balances(user_id,item_id,quantity) values($1,'farm_tian_gong_t12',1)",[actor]);
 assert.deepEqual(await use(actor,spellOp,spell,'T12'),{status:'ok'});
 assert.deepEqual(await use(actor,spellOp,spell,'T12'),{status:'ok'});
 const eventKey='rollback-T12',eventOp=await permit(actor,eventKey);const seed=await seek(q=>q.a<.50&&Math.floor(q.b*6)===2);
 await d.exec("create function public.test_stage13_abort() returns trigger language plpgsql as $$begin raise exception 'TEST_STAGE13_PAYOUT_ABORT';end$$;create trigger test_stage13_abort before insert on farm_v2_terrace.native_event_fruit_v1 for each row execute function public.test_stage13_abort();");
 await assert.rejects(call(actor,eventOp,eventKey),/TEST_STAGE13_PAYOUT_ABORT/);
 const rolled=(await d.query("select (select count(*)::int from farm_v2_terrace.native_event_interactions_v1 where request_key=$1) events,(select count(*)::int from farm_v2_terrace.mutation_receipts_v1 where request_key=$1) receipts,(select remaining from farm_v2_terrace.native_mark_effects_v1 where request_key=$2) effect",[eventKey,spell])).rows[0];assert.deepEqual(rolled,{events:0,receipts:0,effect:1});
 await d.exec('drop trigger test_stage13_abort on farm_v2_terrace.native_event_fruit_v1;drop function public.test_stage13_abort()');
 await d.query('select setseed($1)',[seed]);const success=await call(actor,eventOp,eventKey);assert.equal(success.status,'ok');assert.equal(success.event.sprite_code,'initial-03');
 assert.equal((await d.query('select remaining from farm_v2_terrace.native_mark_effects_v1 where request_key=$1',[spell])).rows[0].remaining,0);

 // Actual stage13 owner mark activation for the other four permitted codes.
 const owner=a[5];
 for(const id of ['T01','T02','T03','T11']){
  await d.query('insert into public.farm_v2_consumable_balances(user_id,item_id,quantity) values($1,$2,1)',[owner,'farm_tian_gong_'+id.toLowerCase()]);
  const k='phase13-'+id,op=await permit(owner,k,'talisman');assert.deepEqual(await use(owner,op,k,id),{status:'ok'});assert.deepEqual(await use(owner,op,k,id),{status:'ok'});
 }
 const castOps=await d.query("select count(*)::int n from public.farm_v2_consumable_ledger where user_id=$1 and source_key like 'phase13-%'",[owner]);assert.equal(castOps.rows[0].n,4);
 const t11Op=await permit(owner,'consume-T11');await seek(q=>q.a<.5);
 assert.equal((await call(owner,t11Op,'consume-T11')).status,'none');assert.equal((await d.query("select remaining from farm_v2_terrace.native_mark_effects_v1 where request_key='phase13-T11'")).rows[0].remaining,0);
 await seek(q=>q.a<.5);
 // Isolated owner effect computation only: no fabricated Gonggong receipt.
 // Deferred native FK is intentionally rolled back after observing the real helper.
 await d.exec('begin');
 const effect=(await d.query("select farm_v2_terrace.resolve_native_mark_effect_v1($1::uuid,'phase13-effect-proof',$2::uuid,$3::date,'mark',2,60,clock_timestamp()) r",[owner,t,w])).rows[0].r;
 assert.deepEqual(effect,{marks:5,extraDamageOnly:60,primaryKind:'mark'});
 assert.deepEqual((await d.query("select farm_v2_terrace.resolve_native_mark_effect_v1($1::uuid,'phase13-effect-proof',$2::uuid,$3::date,'mark',2,60,clock_timestamp()) r",[owner,t,w])).rows[0].r,effect);
 const active=(await d.query("select talisman,remaining from farm_v2_terrace.native_mark_effects_v1 where actor_id=$1 and request_key like 'phase13-%' order by talisman",[owner])).rows;
 assert.deepEqual(active,[{talisman:'T01',remaining:3},{talisman:'T02',remaining:2},{talisman:'T03',remaining:0},{talisman:'T11',remaining:0}]);
 await d.exec('rollback');
 console.log('STAGE13_FIVE_MARK_ACTIVATION_PROOF',{effect,active,ownerEffectProbeRolledBack:true});

 // Stage13 continues to count no-event interactions against the same actor/team daily limit.
 for(let i=0;i<2;i++){const key='quota-stage13-'+i,op=await permit(a[0],key);await seek(q=>q.a<.70);const r=await call(a[0],op,key);assert.equal(r.status,'none');assert.equal(r.remaining,1-i);}
 const quotaOp=await permit(a[0],'quota-stage13-limit');assert.deepEqual(await call(a[0],quotaOp,'quota-stage13-limit'),{status:'daily_limit'});
 assert.deepEqual(await call(a[1],quotaOp,'quota-stage13-limit'),{status:'identity_required'});
 console.log('STAGE13_DAILY_AND_SCOPE_PROOF_PASS');
 // Preserve original two tier distributions and prove bijective five-way fallback, with no reward mapping edits.
 const distribution=(await d.query("select w,tier,count(*)::int n from unnest(array[false,true]) w cross join generate_series(0,99) i cross join lateral farm_v2_terrace.native_daily_event_ticket_v1(i,w) tier group by w,tier")).rows;
 for(const wheel of [false,true])assert.deepEqual(Object.fromEntries(distribution.filter(x=>x.w===wheel).map(x=>[x.tier,x.n])),wheel?{descent:3,initial:18,manifest:5,none:65,resonance:9}:{descent:2,initial:16,manifest:4,none:70,resonance:8});
 const five=(await d.query("select t,count(distinct farm_v2_terrace.native_event_outcome_code_v2(t,i+(i>=case when t='initial' then 3 else 0 end)::int))::int n from unnest(array['initial','resonance','manifest','descent']) t cross join generate_series(0,4) i group by t")).rows;assert(five.every(x=>x.n===5));
 console.log('STAGE13_APPROVED_REAL_TRANSACTION_DELTA_PASS',JSON.stringify({fourFilteredDraws:outputs,actual,rollback:rolled,spellRetry:success.event.sprite_code,ordinaryPhase:r1.event.sprite_code,fiveUniform:five}));
 }finally{await d.close();}})().catch(e=>{console.error(e.code??'error',e.message,e.stack);process.exitCode=1});
