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
 await db.exec(read('terrace-name-deed-authority.candidate.sql'));await db.exec(read('terrace-name-deed-purchase.candidate.sql'));
 await db.exec("set farm_v2.terrace_name_deed_use_install='reviewed-candidate'");await db.exec(read('terrace-native-name-deed-use-closed.candidate.sql'));

 // The old week's authorized roster and canonical mutation receipts below are
 // disposable fixtures of previously completed play. No claim of new gameplay.
 await db.exec("set farm_v2.terrace_captain_succession_install='reviewed-candidate'");await db.exec(read('terrace-native-captain-succession-closed.candidate.sql'));
 await db.exec("create or replace function farm_v2_terrace.week_clock_v1(p_now timestamptz) returns table(week date,weekly_closed boolean) language sql stable as $$select current_setting('qa.continuation_week')::date,false$$;grant execute on function farm_v2_terrace.set_continuation_choice_v1(uuid,uuid,text,date,uuid,timestamptz,boolean) to farm_v2_runtime");
 const c='22000000-0000-4000-8000-000000000003',d='22000000-0000-4000-8000-000000000004',members=[a,b,c,d];
 for(const u of members){await db.query('insert into auth.users values($1)',[u]);await db.query('insert into farm_v2_bank.wallets(user_id,balance) values($1,100)',[u]);}
 for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++)await db.query("insert into public.platform_friendships values($1,$2,'active')",[members[i],members[j]]);
 await db.query("insert into farm_v2_terrace.approved_team_name_v1 values($1,'Succession QA','succession-qa',clock_timestamp()+interval '10 minutes')",[a]);await db.exec('update farm_v2_terrace.team_admission_control_v1 set ordinary_create_enabled=true,direct_enabled=true');await clock('2026-12-14');const at=await attempt(a,'succession-create','create');await runtime();const t=await one("select farm_v2_terrace.create_ordinary_team_v1($1,$2,'succession-create','Succession QA',1::smallint) out",[a,at]);await owner();assert.equal(t.status,'created');
 for(const u of [b,c,d]){const key='join:'+u,ja=await attempt(u,key,'join');await runtime();assert.equal((await one("select farm_v2_terrace.join_direct_friend_team_v1($1,$2,$3,$4) out",[u,ja,key,t.teamId])).status,'joined');await owner();}
 // Explicit historical role/tenure/receipt fixtures; the new renewal is native.
 const ts=['2026-12-14T01:01:00Z','2026-12-14T01:02:00Z','2026-12-14T01:03:00Z','2026-12-14T01:04:00Z'];
 for(let i=0;i<members.length;i++)await db.query(`update farm_v2_terrace.team_seats_v1 set seated_at=$3,role=$4,role_ordinal=$5 where (week,team_id,occupant_id)=(date '2026-12-14',$1,$2)`,[t.teamId,members[i],ts[i],['captain','vice_captain','vice_captain','supervisor'][i],[1,1,2,1][i]]);
 let n=0;async function receipt(u,operation,kind,damage,status='ok'){await db.query("insert into farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,team_id,week,layer,operation,parameters,receipt,completed_at) values($1,$2,$3,'2026-12-14',1,$4,'{}',$5,'2026-12-15T05:00:00Z')",[u,'fixture:'+String(++n),t.teamId,operation,JSON.stringify({status,kind,damage,barrier_left:0,marks:1})]);}
 await receipt(b,'tap','mark',1);await receipt(b,'tap','assist',1);await receipt(c,'tap','mark',90);await receipt(c,'tap','mark',180);await receipt(c,'tap','mark',0);await receipt(c,'tap','mark',99,'unconfirmed');await receipt(c,'event','mark',100);for(let i=0;i<5;i++)await receipt(d,'tap','assist',20);
 await db.exec('update farm_v2_terrace.continuation_gate_v1 set enabled=true');
 for(let i=0;i<members.length;i++){const u=members[i],key='opt:'+u,op=await attempt(u,key,'renew-opt-in');await runtime();assert.equal((await one("select farm_v2_terrace.set_continuation_choice_v1($1,$2,$3,'2026-12-14',$4,$5,true) out",[u,op,key,t.teamId,ts[i]])).status,'ok');await owner();}
 const oldRoles=await db.query("select occupant_id,role,role_ordinal,seated_at from farm_v2_terrace.team_seats_v1 where week='2026-12-14' and team_id=$1 and occupant_id is not null order by occupant_id",[t.teamId]);
 const oldName=await db.query("select * from farm_v2_terrace.weekly_team_identity_v1 where week='2026-12-14' and team_id=$1",[t.teamId]);
 const bal=u=>one("select balance::int out from farm_v2_bank.wallets where user_id=$1",[u]);const renew=()=>one("select farm_v2_terrace.renew_ordinary_incumbent_v1($1,'2026-12-14') out",[t.teamId]);const weeks=()=>one("select count(*)::int out from farm_v2_terrace.team_weeks_v1 where team_id=$1",[t.teamId]);
 await clock('2026-12-21');assert.equal((await renew()).status,'succession_required');await db.exec('update farm_v2_terrace.captain_succession_gate_v1 set enabled=true');
 // Equal timestamp gives no proven earlier join; no arbitrary tie-break.
 for(const table of ['team_seats_v1','continuation_choices_v1']){
  const actorField=table==='team_seats_v1'?'occupant_id':'actor_id';
  await db.query(`update farm_v2_terrace.${table} set seated_at=$3 where team_id=$1 and ${actorField}=$2`,[t.teamId,c,ts[1]]);
 }
 assert.equal((await renew()).status,'succession_rank_unconfirmed');assert.equal(await weeks(),1);
 for(const table of ['team_seats_v1','continuation_choices_v1']){
  const actorField=table==='team_seats_v1'?'occupant_id':'actor_id';
  await db.query(`update farm_v2_terrace.${table} set seated_at=$3 where team_id=$1 and ${actorField}=$2`,[t.teamId,c,ts[2]]);
 }
 await db.query('update farm_v2_bank.wallets set balance=1 where user_id=$1',[b]);assert.equal((await renew()).status,'succession_insufficient_funds');assert.equal(await weeks(),1);await db.query('update farm_v2_bank.wallets set balance=100 where user_id=$1',[b]);
 await db.query("delete from public.platform_friendships where user_a_id=$1 and user_b_id=$2",[b,c]);assert.equal((await renew()).status,'succession_friendship_unconfirmed');assert.equal(await weeks(),1);await db.query("insert into public.platform_friendships values($1,$2,'active')",[b,c]);
 await db.exec("create function public.fail_successor() returns trigger language plpgsql as $$begin if NEW.request_key like 'terrace-team-renew:%' then raise exception 'SUCCESSOR_LEDGER_FAILURE';end if;return NEW;end$$;create trigger fail_successor before insert on farm_v2_bank.ledger for each row execute function public.fail_successor()");
 await assert.rejects(renew(),/SUCCESSOR_LEDGER_FAILURE/);assert.equal(await weeks(),1);assert.equal(await bal(b),100);await db.exec('drop trigger fail_successor on farm_v2_bank.ledger');
 const r=await renew();assert.equal(r.status,'renewed');assert.equal(r.charged,68);assert.equal(r.teamId,t.teamId);assert.equal(await bal(a),12);assert.equal(await bal(b),32);assert.equal(await bal(c),100);assert.equal(await bal(d),100);assert.deepEqual(await renew(),r);
 const nextRoles=(await db.query("select occupant_id,role,role_ordinal from farm_v2_terrace.team_seats_v1 where week='2026-12-21' and team_id=$1 and occupant_id is not null order by occupant_id",[t.teamId])).rows;
 assert.deepEqual(nextRoles.map(x=>[x.occupant_id,x.role]),[[a,'member'],[b,'captain'],[c,'vice_captain'],[d,'supervisor']]);
 assert.equal(await one("select payer out from farm_v2_terrace.ordinary_continuation_receipts_v1 where team_id=$1",[t.teamId]),b);assert.equal(await one("select count(*)::int out from farm_v2_bank.ledger where user_id=$1",[b]),1);assert.equal(await one("select count(*)::int out from farm_v2_terrace.live_tiles_v1 where team_id=$1 and week='2026-12-21'",[t.teamId]),664);
 assert.deepEqual((await db.query("select occupant_id,role,role_ordinal,seated_at from farm_v2_terrace.team_seats_v1 where week='2026-12-14' and team_id=$1 and occupant_id is not null order by occupant_id",[t.teamId])).rows,oldRoles.rows);
 assert.deepEqual((await db.query("select * from farm_v2_terrace.weekly_team_identity_v1 where week='2026-12-14' and team_id=$1",[t.teamId])).rows,oldName.rows);assert.equal(await one("select name_key out from farm_v2_terrace.weekly_team_identity_v1 where week='2026-12-21' and team_id=$1",[t.teamId]),'succession-qa');
 console.log('NATIVE_CAPTAIN_SUCCESSION_DIFF_PASS',JSON.stringify({pastRoleAndReceiptFixtureOnly:true,rank:'vice:2 hits including assist; earlier join defeats same count/higher damage; supervisor5 excluded',fee:r.charged,oldCaptain:12,nextCaptain:32,replay:true,rollback:true,friendshipGuard:true,exactTieClosed:true,rankedSuccessorFundsGuard:true,originalNameRetained:true,historicalUnchanged:true,newCaptain:true,newTiles:664}));
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where,detail:e.detail}));process.exitCode=1;}finally{await db.close();}
