import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const src=p=>execFileSync('git',['show','a1c9a92:'+p],{encoding:'utf8',maxBuffer:4000000});
const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const a='22000000-0000-4000-8000-000000000001', b='22000000-0000-4000-8000-000000000002';
const one=(q,v=[])=>db.query(q,v).then(r=>r.rows[0].out);
const owner=()=>db.exec('set session authorization postgres');
const runtime=()=>db.exec('set session authorization farm_v2_runtime');
async function attempt(actor,key,action){const op=randomUUID(); await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,$4,'OPEN')",[op,actor,key,'POST:/farm/v2/terrace/team/'+action]);return op;}
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create table auth.users(id uuid primary key);create table public.core_wallet_ledger(id uuid primary key);create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,primary key(user_a_id,user_b_id));create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text);create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users where id=$1)';create function public.farm_v2_effective_paid_crystals(uuid) returns integer language sql as 'select 0';`);
 const authority=src('artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql').match(/CREATE OR REPLACE FUNCTION public\.farm_v2_read_friend_access[\s\S]+?\$fn\$;/)[0];
 await db.exec(authority);await db.exec(src('lib/db/migrations/0004_farm_v2_local_coin_bank.sql').split('CREATE FUNCTION farm_v2_bank.read_balances')[0]);
 await db.exec(src('lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql'));
 for(const f of ['grid-read','team-seats','live-counters','private-tap-lock','sealed-team-grid','mutation-receipts','personal-score-receipts','break-week-snapshot','team-direct-admission','team-create-ordinary'])await db.exec(src('deploy/farm-v2-api/migrations/terrace-'+f+'-v1-up.sql'));
 await db.exec(read('terrace-harmony-prospective-time.candidate.sql'));
 // Use the exact existing frozen table contract. Its original rank algorithm
 // is already separately proven and is deliberately not rerun here.
 const frozen=read('terrace-harmony-name-deed-freeze.candidate.sql');
 await db.exec(frozen.slice(frozen.indexOf('CREATE TABLE'),frozen.indexOf('-- Protect the existing')));
 await db.exec("set farm_v2.terrace_harmony_membership_install='reviewed-candidate'");
 await db.exec(read('terrace-harmony-membership-cutoff.candidate.sql'));
 const current=await one("select week::text out from farm_v2_terrace.week_clock_v1(clock_timestamp())");
 const future=await one("select ($1::date+14)::text out",[current]);
 await db.query("insert into farm_v2_terrace.harmony_time_weeks_v1(week) values($1)",[future]);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.harmony_membership_weeks_v1 where week=$1",[future]),1);
 await assert.rejects(db.query("insert into farm_v2_terrace.harmony_time_weeks_v1(week) values($1)",[current]),/HARMONY_TIME_REQUIRES_FUTURE_EMPTY_WEEK/);
 // A local fixture represents install BEFORE the current test week. No
 // native production guard or user-supplied time is relaxed in the candidate.
 await db.exec("set session_replication_role=replica");
 await db.query("insert into farm_v2_terrace.harmony_time_weeks_v1 values($1,($1::date-1)::timestamptz)",[current]);
 await db.query("insert into farm_v2_terrace.harmony_membership_weeks_v1 values($1,($1::date-1)::timestamptz)",[current]);
 await db.exec("set session_replication_role=origin");
 await db.query('insert into auth.users values($1),($2)',[a,b]);
 await db.query('insert into farm_v2_bank.wallets(user_id,balance) values($1,300),($2,0)',[a,b]);
 await db.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,'Harmony QA','harmony-qa',clock_timestamp()+interval '10 minutes')",[a]);
 await db.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[a,b]);
 await db.exec('update farm_v2_terrace.team_admission_control_v1 set ordinary_create_enabled=true,direct_enabled=true');
 const ca=await attempt(a,'harmony-create','create');await runtime();
 const t=await one("select farm_v2_terrace.create_ordinary_team_v1($1,$2,'harmony-create','Harmony QA',1::smallint) out",[a,ca]);
 assert.equal(t.status,'created');await owner();
 const ja=await attempt(b,'harmony-join','join');await runtime();
 const j=await one("select farm_v2_terrace.join_direct_friend_team_v1($1,$2,'harmony-join',$3) out",[b,ja,t.teamId]);
 assert.equal(j.status,'joined');await owner();
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.harmony_membership_events_v1 where event_kind='join' and week=$1",[current]),2);
 // Role change keeps membership intact; removing the occupant closes tenure.
 await db.query("update farm_v2_terrace.team_seats_v1 set role='vice_captain',role_ordinal=1 where (week,team_id,occupant_id)=($1,$2,$3)",[current,t.teamId,b]);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.harmony_membership_events_v1 where week=$1",[current]),2);
 await db.query("update farm_v2_terrace.team_seats_v1 set occupant_id=null,occupant_team_lane=null,seated_at=null,role='member',role_ordinal=null where (week,team_id,occupant_id)=($1,$2,$3)",[current,t.teamId,b]);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.harmony_membership_events_v1 where week=$1 and actor_id=$2 and event_kind='leave'",[current,b]),1);
 // Direct occupant mutation without a native admission is rolled back.
 const stray=randomUUID();await assert.rejects(db.query("update farm_v2_terrace.team_seats_v1 set occupant_id=$3,occupant_team_lane=1,seated_at=clock_timestamp() where (week,team_id,seat_no)=($1,$2,3)",[current,t.teamId,stray]),/HARMONY_MEMBERSHIP_ADMISSION_WITNESS_REQUIRED/);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.team_seats_v1 where occupant_id=$1",[stray]),0);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.harmony_membership_events_v1 where actor_id=$1",[stray]),0);
 assert.equal((await one("select farm_v2_terrace.freeze_harmony_membership_v1($1) out",[current])).status,'not_due');
 assert.equal((await one("select farm_v2_terrace.freeze_harmony_membership_v1('2026-11-23'::date) out")).status,'membership_source_unverified');
 // Old week fixture supplies already-frozen exact score sources. This is
 // not a historical backfill algorithm; candidate will reject unregistered weeks.
 const past='2026-11-30', cut='2026-12-07 05:00+08', team=randomUUID(), actors=[randomUUID(),randomUUID(),randomUUID(),randomUUID()];
 await db.exec("set session_replication_role=replica");
 await db.query("insert into farm_v2_terrace.harmony_time_weeks_v1 values($1,'2026-11-29 05:00+08')",[past]);
 await db.query("insert into farm_v2_terrace.harmony_membership_weeks_v1 values($1,'2026-11-29 05:00+08')",[past]);
 await db.query("insert into farm_v2_terrace.weeks_v1 values($1)",[past]);await db.query("insert into farm_v2_terrace.team_weeks_v1 values($1,$2)",[past,team]);
 await db.query("insert into farm_v2_terrace.harmony_week_frozen_v1 select $1::date,$2::timestamptz,$2::timestamptz,r,encode(sha256(convert_to(jsonb_build_object('week',$1::date,'ranking',r)::text,'UTF8')),'hex') from (select jsonb_build_array(jsonb_build_object('teamId',$3::uuid,'place',1,'value',111000)) r) q",[past,cut,team]);
 for(let i=0;i<actors.length;i++){
  const x=actors[i], day=i===1?'2026-12-05 12:00+08':'2026-11-30 08:10+08';
  await db.query("insert into farm_v2_terrace.team_admission_receipts_v1(actor_id,request_id,week,team_id,lane,seat_no) values($1,$2,$3,$4,1,$5)",[x,'join-fixture-'+i,past,team,i+1]);
  await db.query("insert into farm_v2_terrace.harmony_membership_events_v1(week,team_id,actor_id,seat_no,lane,event_kind,seated_at,occurred_at) values($1,$2,$3,$4,1,'join',$5,$5)",[past,team,x,i+1,day]);
  if(i===3)await db.query("insert into farm_v2_terrace.harmony_membership_events_v1(week,team_id,actor_id,seat_no,lane,event_kind,seated_at,occurred_at) values($1,$2,$3,$4,1,'leave',$5,'2026-12-06 12:00+08')",[past,team,x,i+1,day]);
  for(let k=0;k<(i===2?9:10);k++){
   const key='strike-'+k, d=i===1?5:Math.floor(k/3), dayKey='2026-'+(d===0?'11-30':'12-'+String(d).padStart(2,'0'));
   // Late member's hits cannot fit 10 legitimate prior-day strikes; the test
   // deliberately puts 6 after join and 4 before, which must not count.
   const at=(i===1?(k<3?'2026-12-03 12:00+08':k<6?'2026-12-04 12:00+08':k<9?'2026-12-05 13:00+08':'2026-12-06 12:00+08'):dayKey+' 12:00+08');
   const dayStamp=at.slice(0,10);
   await db.query("insert into farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt) values($1,$2,$3,$4,1,'tap','{}','{\"status\":\"ok\",\"kind\":\"mark\"}')",[x,key,team,past]);
   await db.query("insert into farm_v2_terrace.personal_score_receipts_v1 values($1,$2,$3,$4,$5,$6,$7,1,30)",[x,key,team,past,dayStamp,(k%3)+1,k+1]).catch(async e=>{throw e;});
   await db.query("insert into farm_v2_terrace.break_score_occurrence_v1 values($1,$2,$3)",[x,key,at]);
  }
 }
 await db.exec("set session_replication_role=origin");
 assert.equal((await one("select farm_v2_terrace.freeze_harmony_membership_v1($1) out",[past])).status,'mark_hit_source_unverified');
 await db.query("insert into farm_v2_terrace.break_week_snapshot_v1 select $1::date,$2::timestamptz,$2::timestamptz,count(*),encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(p.actor_id,p.team_id,p.request_key,p.day,p.daily_ordinal,p.weekly_ordinal,p.layer,p.effective_base_breaks,extract(epoch FROM t.occurred_at)) order by p.actor_id,p.weekly_ordinal),'[]'::jsonb)::text,'UTF8')),'hex') from farm_v2_terrace.personal_score_receipts_v1 p join farm_v2_terrace.break_score_occurrence_v1 t using(actor_id,request_key) where p.week=$1",[past,cut]);
 await db.exec("set session_replication_role=origin");
 const out=await one("select farm_v2_terrace.freeze_harmony_membership_v1($1) out",[past]);
 assert.equal(out.status,'frozen');
 const evidence=new Map(out.members.map(x=>[x.actorId,x]));
 assert.equal(evidence.get(actors[0]).membershipEligible,true);assert.equal(evidence.get(actors[2]).markHitsMet,false);
 assert.equal(evidence.has(actors[3]),false);
 assert.equal(evidence.get(actors[1]).tenureMet,false);
 assert.deepEqual(await one("select farm_v2_terrace.freeze_harmony_membership_v1($1) out",[past]),out);
 assert.equal(await one("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.freeze_harmony_membership_v1(date)','EXECUTE') out"),false);
 console.log('HARMONY_NATIVE_MEMBERSHIP_CUTOFF_DELTA_PASS (native create/join + pre-frozen local cutoff fixture; no payout/hosted DB)');
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where,detail:e.detail}));process.exitCode=1;}finally{await db.close();}
