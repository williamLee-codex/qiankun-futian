import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {randomUUID} from 'node:crypto';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const src=p=>process.env.LOCAL_NATIVE_SOURCE_CACHE?JSON.parse(readFileSync(process.env.LOCAL_NATIVE_SOURCE_CACHE,'utf8'))[p]:execFileSync('git',['show','a1c9a92:'+p],{encoding:'utf8',maxBuffer:4000000});const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const a='22000000-0000-4000-8000-000000000001',b='22000000-0000-4000-8000-000000000002';
const one=(q,v=[])=>db.query(q,v).then(r=>r.rows[0].out);const owner=()=>db.exec('set session authorization postgres');const runtime=()=>db.exec('set session authorization farm_v2_runtime');
const clock=w=>db.query("select set_config('qa.continuation_week',$1,false)",[w]);
async function attempt(actor,key,action){const op=randomUUID();await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,$4,'OPEN')",[op,actor,key,'POST:/farm/v2/terrace/team/'+action]);return op;}
const balance=()=>one('select balance::int out from farm_v2_bank.wallets where user_id=$1',[a]);
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create table auth.users(id uuid primary key);create table public.core_wallet_ledger(id uuid primary key);create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users where id=$1)';`);
 for(const f of ['grid-read','team-seats','live-counters','mutation-receipts','personal-score-receipts','break-week-snapshot','grid-boards'])await db.exec(src('deploy/farm-v2-api/migrations/terrace-'+f+'-v1-up.sql'));
 // Exact admission table contracts only: creation and renewal were proven separately.
 const create=src('deploy/farm-v2-api/migrations/terrace-team-create-ordinary-v1-up.sql');
 const direct=src('deploy/farm-v2-api/migrations/terrace-team-direct-admission-v1-up.sql');
 await db.exec(direct.match(/CREATE TABLE farm_v2_terrace\.team_admission_control_v1[\s\S]*?;/)[0]);
 await db.exec(create.match(/ALTER TABLE farm_v2_terrace\.team_admission_control_v1 ADD COLUMN ordinary_create_enabled[^;]*;/)[0]);
 await db.exec(create.match(/CREATE TABLE farm_v2_terrace\.ordinary_team_identity_v1[\s\S]*?;/)[0]);
 await db.exec('insert into farm_v2_terrace.team_admission_control_v1(singleton) values(true)');
 await db.exec(read('terrace-weekly-identity-snapshots.candidate.sql'));
 await db.exec(read('terrace-name-deed-authority.candidate.sql'));await db.exec(read('terrace-name-deed-purchase.candidate.sql'));await db.exec(read('terrace-harmony-prospective-time.candidate.sql'));await db.exec(read('terrace-harmony-name-deed-freeze.candidate.sql'));await db.exec(read('terrace-name-deed-sealed-eligibility.candidate.sql'));
 // Raw historical native facts are a disposable time-crossing fixture only.
 // No frozen rank, podium evidence, qualification result or purchase seeded.
 const current=await one("select week::text out from farm_v2_terrace.week_clock_v1(clock_timestamp())");
 const history=(await db.query("select ($1::date-7*k)::text as week from generate_series(1,3) k order by k desc",[current])).rows.map(x=>x.week);
 const team=randomUUID(),rival=randomUUID(),different=randomUUID();
 await db.query('insert into auth.users values($1),($2)',[a,b]);
 await db.exec('set session_replication_role=replica');
 for(const week of history){
  await db.query("insert into farm_v2_terrace.harmony_time_weeks_v1 values($1,($1::date-1)::timestamptz)",[week]);
  await db.query("insert into farm_v2_terrace.weeks_v1 values($1)",[week]);
  await db.query("insert into farm_v2_terrace.board_source_epochs_v1 values($1,'native-terrace-counters-v1')",[week]);
  for(const [id,key,name,value] of [[team,'continuity-qa','Continuity QA',100],[rival,'rival-qa','Rival QA',110],[different,'another-key','Another Name',120]]){
   await db.query("insert into farm_v2_terrace.team_weeks_v1(week,team_id,week_name_key,week_display_name,week_badge,week_identity_actor) values($1,$2,$3,$4,1,$5)",[week,id,key,name,a]);
   await db.query("insert into farm_v2_terrace.board_team_scores_v1 values($1,$2,$3,$4)",[week,id,name,value]);
   await db.query("insert into farm_v2_terrace.live_team_scores_v1(week,team_id,harmony) values($1,$2,$3)",[week,id,value]);
   await db.query("insert into farm_v2_terrace.harmony_score_reached_v1 values($1,$2,$3,($1::date+interval '1 day') AT TIME ZONE 'Asia/Taipei')",[week,id,value]);
  }
 }
 await db.query('insert into farm_v2_terrace.weeks_v1 values($1)',[current]);
 const tenure=await one("select (($1::date+time '08:00') at time zone 'Asia/Taipei')::text out",[current]);
 const other=randomUUID();
 for(const [id,key,name,lane] of [[team,'continuity-qa','Continuity QA',1],[other,'continuity-other','Another Team',2]]){
  await db.query("insert into farm_v2_terrace.team_weeks_v1(week,team_id,week_name_key,week_display_name,week_badge,week_identity_actor) values($1,$2,$3,$4,1,$5)",[current,id,key,name,a]);
  await db.query("insert into farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal) values($1,$2,1,$3,$4,$5,'captain',1)",[current,id,a,lane,tenure]);
 }
 await db.exec('set session_replication_role=origin');
 const eligibility=()=>one("select farm_v2_terrace.read_name_deed_eligibility_v1($1,$2,$3,$4,'continuity-qa',clock_timestamp()) out",[a,team,current,tenure]);
 assert.equal(await one('select count(*)::int out from farm_v2_terrace.name_deed_finalized_harmony_evidence_v1'),0);
 assert.equal((await eligibility()).qualifyingWeeks,0);
 for(let i=0;i<history.length;i++){
  const w=history[i];const freeze=()=>one('select farm_v2_terrace.freeze_harmony_name_deed_week_v1($1) out',[w]);const result=await freeze();assert.equal(result.status,'frozen');assert.equal(result.count,3);assert.deepEqual(await freeze(),result);assert.equal(await one('select place::int out from farm_v2_terrace.name_deed_finalized_harmony_evidence_v1 where (week,team_id)=($1,$2)',[w,team]),3);
  const e=await eligibility();assert.equal(e.qualifyingWeeks,i+1);assert.equal(e.qualifies,i===2);
 }
 assert.equal(await one('select count(*)::int out from farm_v2_terrace.name_deed_ownership_v1'),0);
 assert.equal((await one("select farm_v2_terrace.read_name_deed_eligibility_v1($1,$2,$3,$4,'continuity-other',clock_timestamp()) out",[a,other,current,tenure])).qualifies,false);
 console.log('NATIVE_NAME_DEED_THREE_PODIUM_SOURCE_DIFF_PASS',JSON.stringify({rawHistoricalFactsFixtureOnly:true,actualFreezeCalls:3,rank:3,qualifiesAfter:3,otherTeamFails:true,freezeReplay:true,ownershipUntouched:true}));
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where,detail:e.detail}));process.exitCode=1;}finally{await db.close();}
