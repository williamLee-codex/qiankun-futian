import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const farm=new PGlite(),core=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [actor,captain,member,team,op,attempt,actor2,op2,actor3,op3,actor4,op4]=[1,2,3,4,5,6,11,12,13,14,15,16].map(id),week='2026-12-21',term='2026-12-21 00:00:00Z';
const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const show=f=>execFileSync('git',['-C',process.env.CORE_SOURCE,'show','39bbe2bc:'+f],{encoding:'utf8'});
const base=readFileSync(new URL('./verify-random-dual-db-seat-diff.pglite.mjs',import.meta.url),'utf8').match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];
const fixture=base.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k])).replace('request_id text,lane smallint);',"request_id text,lane smallint,seat_no smallint,admission_kind text CHECK(admission_kind IN ('direct_join','ordinary_create')),UNIQUE(actor_id,request_id));");
const one=(db,q,args=[])=>db.query(q,args).then(r=>r.rows[0].x);
const rec=(o,step,provider,receipt)=>one(farm,'select farm_v2_terrace.record_random_recovery_step_v1($1,$2,$3,$4) x',[o,step,provider,receipt]);
const snap=(o,a)=>one(farm,`select jsonb_build_object('seats',(select count(*) from farm_v2_terrace.team_seats_v1 where occupant_id=$2),'receipts',(select count(*) from farm_v2_terrace.team_admission_receipts_v1 where actor_id=$2),'state',(select state from farm_v2_terrace.random_recovery_v1 where operation_id=$1)) x`,[o,a]);
async function reserve(o,a){
 const auth=o===op?attempt:o, key='match-'+o;
 await farm.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,'POST:/farm/v2/terrace/team/match','OPEN')",[auth,a,key]);
 const q='select farm_v2_terrace.reserve_random_dual_db_intent_v1($1,$2,$3,$4,$5,$6,$7,$8) x',args=[o,a,auth,key,week,team,captain,term];
 assert.equal((await one(farm,q,[o,a,id(999),key,week,team,captain,term])).status,'identity_required');
 const r=await one(farm,q,args);assert.equal(r.status,'reserved_intent');assert.equal(r.operationId,o);assert.equal(r.state,'farm_reserved');
 assert.deepEqual(await one(farm,q,args),r);assert.deepEqual(await snap(o,a),{seats:0,receipts:0,state:'farm_reserved'});
 return r.receipt;
}
const ensure=(o,a,r)=>one(core,'select farm_terrace_random_friend.ensure_friend($1,$2,$3,$4,$5,$6,$7) x',[o,a,captain,team,week,term,r]);
const edges=()=>one(core,'select count(*)::int x from public.platform_friendships');
try{
 await farm.exec(fixture);await farm.exec('create table public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text)');
 await farm.exec(read('0015_farm_v2_terrace_random_recovery.candidate.sql'));
 await farm.exec("set farm_v2.terrace_random_admission_install='reviewed-candidate';set farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate';set farm_v2.terrace_random_refuse_release_install='reviewed-candidate'");
 for(const f of ['farm-terrace-random-dual-db-admission.candidate.sql','farm-terrace-native-random-confirmed-admit.candidate.sql','farm-terrace-native-random-refuse-release.candidate.sql'])await farm.exec(read(f));
 await farm.exec('update farm_v2_terrace.random_dual_db_admission_gate_v1 set enabled=true');
 const table=show('supabase/migrations/0022_create_platform_friends_and_farm_assists.sql').match(/CREATE TABLE IF NOT EXISTS public\.platform_friendships \([\s\S]+?\n\);/)[0];
 await core.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);${table} create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users where id=$1)';create table public.farm_v2_player_state(user_id text primary key,warehouse_state jsonb);`);
 const all=[actor,captain,actor2,actor3,actor4,...Array.from({length:30},(_,i)=>id(100+i))];
 await core.query('insert into auth.users select x from unnest($1::uuid[]) x',[all]);await core.query("insert into public.farm_v2_player_state select x::text,'{\"seeds\":{},\"crops\":{}}' from unnest($1::uuid[]) x",[all]);
 await core.exec(readFileSync(process.env.CORE_CAPACITY_EXPORT,'utf8'));
 await core.exec("set farm_v2.friend_capacity_owner_review='approved-isolated-install'");await core.exec(show('qa/farm-batch-candidate/scoped-core-friend-capacity.review.sql'));
 await core.exec("set farm_v2.terrace_random_friend_install='reviewed-candidate'");await core.exec(readFileSync(process.env.CORE_SOURCE+'/qa/farm-batch-candidate/terrace-random-native-friend-receipt.review.sql','utf8'));
 await core.exec('update farm_terrace_random_friend.gate set enabled=true');
 const first=await ensure(op,actor,await reserve(op,actor));assert.equal(first.status,'created');assert.equal(await edges(),1);await rec(op,'core_create','core',first.receipt);

 const joined=await one(farm,'select farm_v2_terrace.admit_confirmed_random_pair_v1($1,$2,$3,$4) x',[op,actor,attempt,first.receipt]);assert.equal(joined.status,'joined');assert.equal(joined.seat,3);
 const confirmation=await one(core,'select farm_terrace_random_friend.confirm_admitted($1,$2,$3) x',[op,first.receipt,joined.receipt]);assert.equal(confirmation.status,'confirmed');
 assert.deepEqual(await one(farm,'select farm_v2_terrace.admit_confirmed_random_pair_v1($1,$2,$3,$4) x',[op,actor,attempt,first.receipt]),joined);
 assert.deepEqual(await snap(op,actor),{seats:1,receipts:1,state:'completed'});assert.equal(await edges(),1);
 // New test-only intent: captain opts out after the actual provisional friendship.
 const second=await ensure(op2,actor2,await reserve(op2,actor2));assert.equal(second.status,'created');await rec(op2,'core_create','core',second.receipt);assert.equal(await edges(),2);
 await farm.exec('update farm_v2_terrace.random_opt_in_v1 set enabled=false');
 const refusal=await one(farm,'select farm_v2_terrace.refuse_confirmed_random_pair_v1($1,$2,$3) x',[op2,actor2,second.receipt]);assert.equal(refusal.status,'refused');
 const reverted=await one(core,'select farm_terrace_random_friend.revert_created($1,$2,$3) x',[op2,second.receipt,refusal.receipt]);assert.equal(reverted.status,'reverted');await rec(op2,'core_revert_created','core',reverted.receipt);
 const released=await one(farm,'select farm_v2_terrace.release_refused_random_pair_v1($1,$2,$3) x',[op2,actor2,reverted.receipt]);assert.equal(released.status,'released');assert.deepEqual(await snap(op2,actor2),{seats:0,receipts:0,state:'released'});assert.equal(await edges(),1);
 // A team can fill after Core created a provisional relation. The actual
 // native seat limit produces an exact refusal, then Core reverts and Farm releases.
 await farm.exec('update farm_v2_terrace.random_opt_in_v1 set enabled=true');
 const fourth=await ensure(op4,actor4,await reserve(op4,actor4));assert.equal(fourth.status,'created');await rec(op4,'core_create','core',fourth.receipt);
 await farm.exec("update farm_v2_terrace.team_seats_v1 set occupant_id=gen_random_uuid(),seated_at=clock_timestamp(),occupant_team_lane=1 where seat_no>3 and occupant_id is null");
 const full=await one(farm,'select farm_v2_terrace.refuse_confirmed_random_pair_v1($1,$2,$3) x',[op4,actor4,fourth.receipt]);assert.equal(full.receipt,'refuse:'+op4+':team_full');
 const undoFull=await one(core,'select farm_terrace_random_friend.revert_created($1,$2,$3) x',[op4,fourth.receipt,full.receipt]);assert.equal(undoFull.status,'reverted');await rec(op4,'core_revert_created','core',undoFull.receipt);
 assert.equal((await one(farm,'select farm_v2_terrace.release_refused_random_pair_v1($1,$2,$3) x',[op4,actor4,undoFull.receipt])).status,'released');assert.deepEqual(await snap(op4,actor4),{seats:0,receipts:0,state:'released'});assert.equal(await edges(),1);
 await farm.exec('update farm_v2_terrace.team_seats_v1 set occupant_id=null,seated_at=null,occupant_team_lane=null where seat_no>3');
 // The same exact cross-store recovery applies when the existing three-lane
 // native limit is exhausted by immutable prior admission receipts.
 const op5=id(17),fifth=await ensure(op5,actor4,await reserve(op5,actor4));assert.equal(fifth.status,'created');await rec(op5,'core_create','core',fifth.receipt);
 for(let lane=1;lane<=3;lane++)await farm.query("insert into farm_v2_terrace.team_admission_receipts_v1(week,team_id,actor_id,request_id,lane,seat_no,admission_kind) values($1,$2,$3,$4,$5,1,'ordinary_random')",[week,id(200+lane),actor4,'prior-'+lane,lane]);
 const laneFull=await one(farm,'select farm_v2_terrace.refuse_confirmed_random_pair_v1($1,$2,$3) x',[op5,actor4,fifth.receipt]);assert.equal(laneFull.receipt,'refuse:'+op5+':weekly_lane_full');
 const undoLane=await one(core,'select farm_terrace_random_friend.revert_created($1,$2,$3) x',[op5,fifth.receipt,laneFull.receipt]);assert.equal(undoLane.status,'reverted');await rec(op5,'core_revert_created','core',undoLane.receipt);
 assert.equal((await one(farm,'select farm_v2_terrace.release_refused_random_pair_v1($1,$2,$3) x',[op5,actor4,undoLane.receipt])).status,'released');assert.deepEqual(await snap(op5,actor4),{seats:0,receipts:3,state:'released'});assert.equal(await edges(),1);
 // Existing native capacity rejects the new relation without a partial edge.
 await core.query("insert into public.platform_friendships(user_a_id,user_b_id,status) select least($1::uuid,x),greatest($1::uuid,x),'active' from unnest($2::uuid[]) x",[captain,all.slice(5,34)]);
  const total=await edges(),reserve3=await reserve(op3,actor3);
 const denied=await ensure(op3,actor3,reserve3);assert.equal(denied.status,'refused');assert.equal(denied.reason,'FRIEND_CAPACITY_FULL');assert.deepEqual(await ensure(op3,actor3,reserve3),denied);
 assert.equal(await edges(),total);assert.equal((await one(core,'select farm_terrace_random_friend.confirm_admitted($1,$2,$3) x',[op3,denied.receipt,'admit:'+op3])).status,'not_owned');
 assert.equal((await one(core,'select farm_terrace_random_friend.revert_created($1,$2,$3) x',[op3,denied.receipt,'fake-refuse'])).status,'not_owned');
 await rec(op3,'core_refuse','core',denied.receipt);
 const released3=await one(farm,'select farm_v2_terrace.release_refused_random_pair_v1($1,$2,$3) x',[op3,actor3,denied.receipt]);assert.equal(released3.status,'released');assert.deepEqual(await snap(op3,actor3),{seats:0,receipts:0,state:'released'});assert.equal(await edges(),total);
 console.log('TERRACE_DUAL_NATIVE_RANDOM_RECEIPTS_PASS');
}catch(error){console.error(JSON.stringify({message:error.message,code:error.code,where:error.where,detail:error.detail}));process.exitCode=1;}
finally{await Promise.all([farm.close(),core.close()]);}
