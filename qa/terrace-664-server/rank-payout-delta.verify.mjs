import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const { PGlite } = await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db = new PGlite();
const file = path => readFileSync(path, "utf8");
const historicalCommonFixture = execFileSync("git", ["show", "0574d75b:qa/terrace-664-server/break-common-mail.pg16.sql"], {encoding:"utf8"});
const oldPrefix = historicalCommonFixture.split(/^\\ir /m)[0];
const approvedOriginal = file("artifacts/api-server/docs/sql/original-0051-recovery/rank-mail/0025-formal-guarded.sql");
const names = ["farm_v2_rank.authorize_reward_mail","core.inbox_enqueue","farm_v2_rewards.rank_inbox_grant","public.inbox_action"];
const originals = names.map(name => {
  const escape = name.replaceAll(".", "\\.");
  const match = approvedOriginal.match(new RegExp("^CREATE (?:OR REPLACE )?FUNCTION "+escape+"\\(.*?\\bAS (\\$[A-Za-z_]+\\$)\\s*.*?\\1;","ms"));
  assert.ok(match,name);
  return match[0];
}).join("\n");
const sql = file("docs/sql/candidates/terrace-approved-rank-payout-delta.candidate.sql");
async function scalar(q) { return Object.values((await db.query(q)).rows[0])[0]; }
try {
 await db.exec("create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;");
 await db.exec(oldPrefix);
 await db.exec(file("lib/db/migrations/0002_farm_v2_game_baseline.sql"));
 await db.exec(file("lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql"));
 // Minimal local stand-ins only for already-frozen receipt substrate; this does
 // not re-run or certify legacy freeze, top-ten preparation, or native gameplay.
 await db.exec(`
 create schema farm_v2_terrace;
 create schema farm_v2_terrace_sealed_private;
 create table farm_v2_terrace.break_week_snapshot_v1(week date primary key,cutoff timestamptz not null,snapshot_sha256 text not null);
 create table farm_v2_terrace.break_week_places_v1(week date,actor_id uuid,place int,score int,exact_tie boolean,primary key(week,actor_id));
 create table farm_v2_terrace_sealed_private.break_chest_policy_v1(singleton bool primary key,enabled bool not null,first_week date,policy_id uuid);
 create table farm_v2_terrace_sealed_private.break_chest_prepared_v1(week date primary key,settlement_sha text,policy_id uuid);
 create function farm_v2_terrace.freeze_break_week_v1(date) returns jsonb language sql as 'select jsonb_build_object(''status'',''frozen'')';
 create function farm_v2_terrace.live_clock_v1(timestamptz) returns table(week date) language sql as 'select date ''2026-12-07''';
 create function farm_v2_terrace_sealed_private.prepare_break_chest_v1(date) returns jsonb language sql as 'select jsonb_build_object(''status'',''prepared_for_mail'',''sha256'',repeat(''a'',64))';
 create table farm_v2_terrace_sealed_private.rank_receipt(payout_id uuid,week_key date,board text,settlement_sha text,owner_id uuid);
 create function farm_v2_terrace_sealed_private.queue_break_mail_v1(uuid) returns uuid language sql as 'select null::uuid';
 create function public.farm_v2_resolve_verified_wallet_owner(text) returns uuid language sql stable as 'select auth_user_id from core.users where auth_user_id::text=$1 and status=''active''';
 `);
 await db.exec(originals);
 for(const [path,name] of [["terrace-break-week-snapshot-v1-up.sql","farm_v2_terrace.freeze_break_week_v1"],["terrace-private-break-chest-preparation-v1-up.sql","farm_v2_terrace_sealed_private.prepare_break_chest_v1"]]){
   const origin=execFileSync("git",["show","0574d75b:deploy/farm-v2-api/migrations/"+path],{encoding:"utf8"}); const escaped=name.replaceAll(".","\\.");
   const src=origin.match(new RegExp("^CREATE FUNCTION "+escaped+"\\(.*?\\bAS (\\$[A-Za-z_]+\\$)\\s*.*?\\1;","ms"))[0].replace("CREATE FUNCTION","CREATE OR REPLACE FUNCTION"); await db.exec(src);
 }
 const worker=execFileSync("git",["show","0574d75b:deploy/farm-v2-api/migrations/terrace-break-common-mail-worker-v1-up.sql"], {encoding:"utf8"}); await db.exec(worker);
 // Do not weaken the production candidate's digest guard. Actual extracted
 // mailbox functions are loaded locally and tested byte-for-byte against it.
 await db.exec("set farm_v2.terrace_rank_payout_install='reviewed-candidate'");
 await db.exec(sql);
 // Test-only substitutes for previous validated freeze and top-ten preparation.
 await db.exec("create or replace function farm_v2_terrace.freeze_break_week_v1(p_week date) returns jsonb language sql as 'select jsonb_build_object(''status'',''frozen'')'; create or replace function farm_v2_terrace_sealed_private.prepare_break_chest_v1(p_week date) returns jsonb language sql as 'select jsonb_build_object(''status'',''prepared_for_mail'',''sha256'',repeat(''a'',64))';");
 assert.equal(await scalar("select count(*)::int from farm_v2_terrace_sealed_private.approved_rank_award_v1('harmony',11)"),0);
 assert.equal(await scalar("select count(*)::int from farm_v2_terrace_sealed_private.approved_rank_award_v1('craft',101)"),0);
 const bands=await db.query("select p.board,p.place,r.* from (values ('harmony',1),('harmony',10),('craft',1),('craft',100),('breach',11),('breach',21),('breach',51),('breach',100)) p(board,place) cross join lateral farm_v2_terrace_sealed_private.approved_rank_award_v1(p.board,p.place) r");
 assert.deepEqual(bands.rows.map(x=>[x.threshold,x.zhu,x.bodhi,x.creation,x.sand,x.jade,x.chest_count]),[[111000,30,15,5,0,0,0],[108000,15,6,2,0,0,0],[105,60,30,10,10,7,0],[95,10,5,2,4,1,0],[2650,25,12,4,0,0,0],[2650,20,10,3,0,0,0],[2600,10,5,2,0,0,0],[2600,10,5,2,0,0,0]]);
 const actors=["a1000000-0000-4000-8000-000000000001","a1000000-0000-4000-8000-000000000002","a1000000-0000-4000-8000-000000000003","a1000000-0000-4000-8000-000000000004"];
 const policy="b1000000-0000-4000-8000-000000000001";
 const week="2026-11-30", at="2026-12-07 05:00+08";
 await db.exec(`
 insert into farm_v2_terrace.break_week_snapshot_v1 values('${week}','${at}',repeat('a',64));
 insert into farm_v2_terrace_sealed_private.break_chest_prepared_v1 values('${week}',repeat('a',64),'${policy}');
 insert into farm_v2_terrace_sealed_private.break_chest_policy_v1 values(true,false,'${week}','${policy}');
 insert into farm_v2_rank.control values(true);
 insert into farm_v2_rank.reward_mail_control values(true,true);
 insert into core.mail_asset_catalog values('farm_v2.rank_reward_bundle_v1','farm_v2','farm_v2',1);
 `);
 for(let i=0;i<actors.length;i++){
   const actor=actors[i];
   await db.exec(`insert into core.users values(gen_random_uuid(),'${actor}','active');
    insert into farm_v2_rank.participants values('${actor}');
    insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values('${actor}','{}','{}','{}','{}','{}');
    insert into farm_v2_terrace.break_week_places_v1 values('${week}','${actor}',${[11,21,51,100][i]},${[2650,2650,2600,2599][i]},false);`);
 }
 const queue = actor=>scalar(`select farm_v2_terrace_sealed_private.queue_break_lower_mail_v1('${week}','${actor}')`);
 assert.equal(await queue(actors[0]),null);
 assert.equal(await scalar("select has_function_privilege('farm_v2_runtime','farm_v2_terrace_sealed_private.queue_break_lower_mail_v1(date,uuid)','EXECUTE')"),false);
 await db.exec("update farm_v2_terrace_sealed_private.break_chest_policy_v1 set enabled=true");
 const first=await queue(actors[0]); assert.ok(first);
 assert.equal(await queue(actors[0]),first);
 const next=await queue(actors[1]); const final=await queue(actors[2]); assert.ok(next); assert.ok(final);
 assert.equal(await queue(actors[3]),null);
 assert.equal(await scalar("select count(*)::int from public.farm_v2_terrace_fruit_grants"),0);
 async function claim(who,mail){ await db.query("select set_config('qa.auth_uid',$1,false)",[who]);return scalar(`select public.inbox_action('claim','${mail}')`); }
 assert.equal((await claim(actors[1],first)).status,"not_found");
 assert.equal((await claim(actors[0],first)).status,"claimed");
 assert.equal((await claim(actors[0],first)).status,"claim_not_required");
 await db.exec(`create function public.qa_force_fruit_error() returns trigger language plpgsql as $$begin if new.user_id='${actors[1]}' then raise exception 'FORCED_LOWER_ROLLBACK';end if;return new;end$$;
 create trigger qa_force_fruit_error before insert on public.farm_v2_terrace_fruit_grants for each row execute function public.qa_force_fruit_error();`);
 assert.equal((await claim(actors[1],next)).status,"partial_failure");
 assert.equal(await scalar(`select count(*)::int from farm_v2_rank.reward_mail_grants where recipient='${actors[1]}'`),0);
 assert.equal(await scalar(`select count(*)::int from core.mail_attachments where message_id='${next}' and claimed_at is not null`),0);
 await db.exec("drop trigger qa_force_fruit_error on public.farm_v2_terrace_fruit_grants");
 assert.equal((await claim(actors[1],next)).status,"claimed");
 assert.equal((await claim(actors[2],final)).status,"claimed");
 assert.deepEqual((await db.query("select zhu,bodhi,creation from public.farm_v2_terrace_fruit_grants order by user_id")).rows.map(x=>[x.zhu,x.bodhi,x.creation]),[[25,12,4],[20,10,3],[10,5,2]]);
 await db.exec("set session authorization farm_v2_runtime");
 const worked=await scalar("select public.farm_v2_break_rank_mail_maintenance_v1()");
 assert.deepEqual([worked.status,worked.attempted,worked.accepted],["ready",3,3]);
 assert.deepEqual(await scalar("select public.farm_v2_break_rank_mail_maintenance_v1()"),worked);
 console.log("TERRACE_APPROVED_RANK_PAYOUT_FRUIT_ONLY_DELTA_PASS (local pre-frozen fixture, original protected inbox functions, no hosted DB)");
} catch(e) { console.error(e.message,e.code,e.where,e.query); process.exitCode=1; } finally {await db.close();}
