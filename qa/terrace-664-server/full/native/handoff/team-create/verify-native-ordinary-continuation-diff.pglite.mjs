import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {randomUUID} from 'node:crypto';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const src=p=>execFileSync('git',['show','a1c9a92:'+p],{encoding:'utf8',maxBuffer:4000000});const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const a='22000000-0000-4000-8000-000000000001',b='22000000-0000-4000-8000-000000000002';
const one=(q,v=[])=>db.query(q,v).then(r=>r.rows[0].out);const owner=()=>db.exec('set session authorization postgres');const runtime=()=>db.exec('set session authorization farm_v2_runtime');
const clock=w=>db.query("select set_config('qa.continuation_week',$1,false)",[w]);
async function attempt(actor,key,action){const op=randomUUID();await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,$3,$4,'OPEN')",[op,actor,key,'POST:/farm/v2/terrace/team/'+action]);return op;}
const balance=()=>one('select balance::int out from farm_v2_bank.wallets where user_id=$1',[a]);
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;create schema auth;create table auth.users(id uuid primary key);create table public.core_wallet_ledger(id uuid primary key);create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,primary key(user_a_id,user_b_id));create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text);create function public.farm_v2_identity_active(uuid) returns boolean language sql as 'select exists(select from auth.users where id=$1)';create function public.farm_v2_effective_paid_crystals(uuid) returns integer language sql as 'select 0';`);
 const authority=src('artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations/0131_farm_v2_friend_operation_barrier.sql').match(/CREATE OR REPLACE FUNCTION public\.farm_v2_read_friend_access[\s\S]+?\$fn\$;/)[0];await db.exec(authority);
 await db.exec(src('lib/db/migrations/0004_farm_v2_local_coin_bank.sql').split('CREATE FUNCTION farm_v2_bank.read_balances')[0]);
 await db.exec(src('lib/db/migrations/0027_farm_v2_terrace_sealed_geometry.sql'));
 for(const f of ['grid-read','team-seats','live-counters','private-tap-lock','sealed-team-grid','mutation-receipts','personal-score-receipts','break-week-snapshot','team-direct-admission','team-create-ordinary'])await db.exec(src('deploy/farm-v2-api/migrations/terrace-'+f+'-v1-up.sql'));
 await db.exec(read('terrace-weekly-identity-snapshots.candidate.sql'));
 await db.exec("set farm_v2.terrace_continuation_install='reviewed-candidate'");await db.exec(read('terrace-native-ordinary-continuation-closed.candidate.sql'));
 // Only the disposable local clock and roles change. The actual terrain, wallet,
 // native create/join, receipt guards and renewal functions remain unchanged.
 await db.exec("create or replace function farm_v2_terrace.week_clock_v1(p_now timestamptz) returns table(week date,weekly_closed boolean) language sql stable as $$select current_setting('qa.continuation_week')::date,false$$; grant execute on function farm_v2_terrace.set_continuation_choice_v1(uuid,uuid,text,date,uuid,timestamptz,boolean) to farm_v2_runtime;");
 await db.query('insert into auth.users values($1),($2)',[a,b]);await db.query('insert into farm_v2_bank.wallets(user_id,balance) values($1,300),($2,0)',[a,b]);await db.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,'Renew QA','renew-qa',clock_timestamp()+interval '10 minutes')",[a]);await db.query("insert into public.platform_friendships values(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),'active')",[a,b]);
 await db.exec('update farm_v2_terrace.team_admission_control_v1 set ordinary_create_enabled=true,direct_enabled=true');await clock('2026-12-07');const ca=await attempt(a,'create-renew','create');await runtime();const t=await one("select farm_v2_terrace.create_ordinary_team_v1($1,$2,'create-renew','Renew QA',1::smallint) out",[a,ca]);assert.equal(t.status,'created');await owner();
 const ja=await attempt(b,'join-renew','join');await runtime();assert.equal((await one("select farm_v2_terrace.join_direct_friend_team_v1($1,$2,'join-renew',$3) out",[b,ja,t.teamId])).status,'joined');await owner();await db.exec('update farm_v2_terrace.continuation_gate_v1 set enabled=true');assert.equal(await balance(),212);
 async function choices(week){for(const actor of [a,b]){const tenure=await one('select seated_at out from farm_v2_terrace.team_seats_v1 where (week,team_id,occupant_id)=($1,$2,$3)',[week,t.teamId,actor]);const key='opt:'+week+':'+actor,at=await attempt(actor,key,'renew-opt-in');await runtime();const choice=await one('select farm_v2_terrace.set_continuation_choice_v1($1,$2,$3,$4,$5,$6,true) out',[actor,at,key,week,t.teamId,tenure]);assert.equal(choice.status,'ok');await owner();}}
 const renew=w=>one('select farm_v2_terrace.renew_ordinary_incumbent_v1($1,$2::date) out',[t.teamId,w]);
 let from='2026-12-07';for(const [next,fee,bal] of [['2026-12-14',68,144],['2026-12-21',58,86],['2026-12-28',58,28]]){await choices(from);await clock(next);
  if(fee===68){await db.exec("create function public.break_renewal() returns trigger language plpgsql as $$begin if NEW.request_key like 'terrace-team-renew:%' then raise exception 'RENEWAL_LEDGER_FAILURE';end if;return NEW;end$$;create trigger break_renewal before insert on farm_v2_bank.ledger for each row execute function public.break_renewal()");await assert.rejects(renew(from),/RENEWAL_LEDGER_FAILURE/);assert.equal(await balance(),212);assert.equal(await one('select count(*)::int out from farm_v2_terrace.team_weeks_v1 where (week,team_id)=($1,$2)',[next,t.teamId]),0);await db.exec('drop trigger break_renewal on farm_v2_bank.ledger');}
  const r=await renew(from);assert.equal(r.status,'renewed');assert.equal(r.charged,fee);assert.equal(r.teamId,t.teamId);assert.equal(await balance(),bal);assert.deepEqual(await renew(from),r);assert.equal(await one('select count(*)::int out from farm_v2_terrace.live_tiles_v1 where (week,team_id)=($1,$2)',[next,t.teamId]),664);assert.equal(await one('select count(*)::int out from farm_v2_terrace.team_seats_v1 where (week,team_id)=($1,$2) and occupant_id is not null',[next,t.teamId]),2);assert.equal(await one('select name_key out from farm_v2_terrace.weekly_team_identity_v1 where (week,team_id)=($1,$2)',[next,t.teamId]),'renew-qa');from=next;
 }
 // New renewal identity feeds the existing Name Deed read/board cutoff contract.
 // No historical wins are invented: the continued team is valid, but no podiums.
 await db.exec(src('deploy/farm-v2-api/migrations/terrace-grid-boards-v1-up.sql'));
 for(const f of ['terrace-name-deed-authority.candidate.sql','terrace-name-deed-purchase.candidate.sql','terrace-harmony-prospective-time.candidate.sql','terrace-harmony-name-deed-freeze.candidate.sql','terrace-name-deed-sealed-eligibility.candidate.sql'])await db.exec(read(f));
 const tenure=await one('select seated_at out from farm_v2_terrace.team_seats_v1 where (week,team_id,occupant_id)=($1,$2,$3)',[from,t.teamId,a]);
 const eligibility=await one("select farm_v2_terrace.read_name_deed_eligibility_v1($1,$2,$3,$4,'renew-qa',clock_timestamp()) out",[a,t.teamId,from,tenure]);
 assert.deepEqual(eligibility,{status:'finalized_evidence_required',qualifies:false,qualifyingWeeks:0});
 assert.equal((await one("select farm_v2_terrace.freeze_harmony_name_deed_week_v1('2026-12-14'::date) out")).status,'source_unverified');
 await choices(from);await clock('2027-01-04');assert.equal((await renew(from)).status,'succession_required');assert.equal(await balance(),28);
 assert.equal(await one('select count(*)::int out from farm_v2_terrace.ordinary_continuation_receipts_v1 where team_id=$1',[t.teamId]),3);assert.equal(await one('select count(*)::int out from farm_v2_bank.ledger where user_id=$1',[a]),4);
 // Installation order: random is allowed to be added later without invalidating
 // the six existing member/captain continuation receipts.
 await db.exec(read('0013_farm_v2_terrace_native_random_opt_in.candidate.sql'));
 await db.exec(read('0015_farm_v2_terrace_random_recovery.candidate.sql'));await db.exec(read('0014_farm_v2_terrace_native_random_roster.candidate.sql'));
 await db.exec("set farm_v2.terrace_random_admission_install='reviewed-candidate';set farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate'");
 await db.exec(read('farm-terrace-random-dual-db-admission.candidate.sql'));await db.exec(read('farm-terrace-native-random-confirmed-admit.candidate.sql'));
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.team_admission_receipts_v1 where admission_kind='ordinary_renewal'"),6);
 const kinds=await one("select pg_get_expr(conbin,conrelid) out from pg_constraint where conrelid='farm_v2_terrace.team_admission_receipts_v1'::regclass and conname='team_admission_receipts_v1_admission_kind_check'");assert.ok(kinds.includes('ordinary_random')&&kinds.includes('ordinary_renewal'));
 // Real renewed week (origin ordinary identity remains in Dec 7): same-name
 // immutable snapshot is usable by the newly installed native random selector
 // and intent reservation without consuming any seat or inventing a friend.
 await clock(from);const c='22000000-0000-4000-8000-000000000003';await db.query('insert into auth.users values($1)',[c]);await db.exec('update farm_v2_terrace.random_opt_in_gate_v1 set enabled=true;update farm_v2_terrace.random_dual_db_admission_gate_v1 set enabled=true');
 const oa=await attempt(a,'renewed-random-opt-in','random-opt-in');await runtime();const opt=await one("select farm_v2_terrace.set_random_opt_in_v1($1,$2,'renewed-random-opt-in',$3,$4,$5,true,0) out",[a,oa,t.teamId,from,tenure]);assert.equal(opt.status,'ok');await owner();
 const candidate=(await db.query('select * from farm_v2_terrace.pick_native_random_candidate_v1($1,$2,false)',[c,from])).rows[0];assert.equal(candidate.team_id,t.teamId);assert.equal(candidate.captain_id,a);assert.equal(candidate.active_count,2);
 const ra=await attempt(c,'renewed-random-reserve','match'),operation=randomUUID();const reservation=await one('select farm_v2_terrace.reserve_random_dual_db_intent_v1($1,$2,$3,$4,$5,$6,$7,$8) out',[operation,c,ra,'renewed-random-reserve',from,t.teamId,a,tenure]);assert.equal(reservation.status,'reserved_intent');assert.equal(await one('select count(*)::int out from farm_v2_terrace.team_seats_v1 where (week,team_id,occupant_id)=($1,$2,$3)',[from,t.teamId,c]),0);
 // An opted-in incumbent with insufficient funds retains the name pending succession.
 const d='22000000-0000-4000-8000-000000000004';
 await db.query('insert into auth.users values($1)',[d]);
 await db.query('insert into farm_v2_bank.wallets(user_id,balance) values($1,200)',[d]);
 await db.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,'Renew QA','renew-qa',clock_timestamp()+interval '10 minutes')",[d]);
 await clock('2027-01-04');
 const da=await attempt(d,'reuse-name','create');await runtime();
 const make=()=>one("select farm_v2_terrace.create_ordinary_team_v1($1,$2,'reuse-name','Renew QA',1::smallint) out",[d,da]);
 assert.equal((await make()).status,'name_taken');await owner();
 assert.equal(await one('select balance::int out from farm_v2_bank.wallets where user_id=$1',[d]),200);
 // The last captain explicitly declines continuation. The same reviewed name
 // is available in the next week, but the old immutable team history stays intact.
 await clock(from);const no=await attempt(a,'no-renew','renew-opt-in');await runtime();
 assert.equal((await one("select farm_v2_terrace.set_continuation_choice_v1($1,$2,'no-renew',$3,$4,$5,false) out",[a,no,from,t.teamId,tenure])).status,'ok');await owner();
 // A captain token is independent of the physical seat: after a lawful role
 // change the actual current captain, not the original seat 1, owns the choice.
 await db.query("update farm_v2_terrace.team_seats_v1 set role='member',role_ordinal=null where (week,team_id,occupant_id)=($1,$2,$3)",[from,t.teamId,a]);
 await db.query("update farm_v2_terrace.team_seats_v1 set role='captain',role_ordinal=1 where (week,team_id,occupant_id)=($1,$2,$3)",[from,t.teamId,b]);
 await clock('2027-01-04');await runtime();assert.equal((await make()).status,'name_taken');await owner();
 await clock(from);const bt=await one('select seated_at out from farm_v2_terrace.team_seats_v1 where (week,team_id,occupant_id)=($1,$2,$3)',[from,t.teamId,b]);const bn=await attempt(b,'new-cap-no-renew','renew-opt-in');await runtime();
 assert.equal((await one("select farm_v2_terrace.set_continuation_choice_v1($1,$2,'new-cap-no-renew',$3,$4,$5,false) out",[b,bn,from,t.teamId,bt])).status,'ok');await owner();
 await clock('2027-01-04');await db.exec('update farm_v2_terrace.continuation_gate_v1 set enabled=false');await runtime();
 assert.equal((await make()).status,'name_taken');await owner();
 await db.exec('update farm_v2_terrace.continuation_gate_v1 set enabled=true');await runtime();const fresh=await make();
 assert.equal(fresh.status,'created');assert.notEqual(fresh.teamId,t.teamId);assert.equal(fresh.charged,88);assert.deepEqual(await make(),fresh);
 await owner();assert.equal(await one('select balance::int out from farm_v2_bank.wallets where user_id=$1',[d]),112);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.weekly_team_identity_v1 where name_key='renew-qa' and team_id=$1",[t.teamId]),4);
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.weekly_team_identity_v1 where name_key='renew-qa' and week='2027-01-04'"),1);
 console.log('TERRACE_NATIVE_ORDINARY_CONTINUATION_68_58_58_PASS');
 // Local fixture only: an already-owned permanent name must not be sold
 // through the ordinary 88-coin create route, even without a current assignment.
 const fixtureReceipt=randomUUID();await db.query("insert into public.core_wallet_ledger values($1)",[fixtureReceipt]);await db.query("insert into farm_v2_terrace.name_deed_ownership_v1 values($1,'deed-qa','Deed QA',$2,clock_timestamp())",[c,fixtureReceipt]);
 await db.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,'Deed QA','deed-qa',clock_timestamp()+interval '10 minutes')",[b]);
 await db.query("update farm_v2_bank.wallets set balance=200 where user_id=$1",[b]);const deedAttempt=await attempt(b,'reject-deed-ordinary','create');await runtime();
 assert.equal((await one("select farm_v2_terrace.create_ordinary_team_v1($1,$2,'reject-deed-ordinary','Deed QA',1::smallint) out",[b,deedAttempt])).status,'name_taken');await owner();
 assert.equal(await one('select balance::int out from farm_v2_bank.wallets where user_id=$1',[b]),200);
 console.log('TERRACE_NATIVE_RELEASED_ORDINARY_NAME_REUSE_PASS');
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where,detail:e.detail}));process.exitCode=1;}finally{await db.close();}
