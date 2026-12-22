import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const { PGlite } = await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db = new PGlite();
const file = path => readFileSync(path, "utf8");
const historicalCommonFixture = process.env.LOCAL_COMMON_MAIL_FIXTURE ? file(process.env.LOCAL_COMMON_MAIL_FIXTURE) : execFileSync("git", ["show", "0574d75b:qa/terrace-664-server/break-common-mail.pg16.sql"], {encoding:"utf8"});
const oldPrefix = historicalCommonFixture.split(/^\\ir /m)[0];
const approvedOriginal = file("artifacts/api-server/docs/sql/original-0051-recovery/rank-mail/0025-formal-guarded.sql");
const names = ["farm_v2_rank.authorize_reward_mail","core.inbox_enqueue","farm_v2_rewards.rank_inbox_grant","public.inbox_action"];
const originals = names.map(name => {
  const escape = name.replaceAll(".", "\\.");
  const match = approvedOriginal.match(new RegExp("^CREATE (?:OR REPLACE )?FUNCTION "+escape+"\\(.*?\\bAS (\\$[A-Za-z_]+\\$)\\s*.*?\\1;","ms"));
  assert.ok(match,name);
  return match[0];
}).join("\n");

const sql=file("docs/sql/candidates/terrace-cutoff-board-payout.candidate.sql");
async function scalar(q) { return Object.values((await db.query(q)).rows[0])[0]; }
try {
 await db.exec("create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;");
 await db.exec(oldPrefix);
 await db.exec(file("lib/db/migrations/0002_farm_v2_game_baseline.sql"));
 await db.exec(file("lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql"));
 await db.exec(originals);
 if(process.env.PEAK_SCOPE_ABI==='1'){
 // Replay only the already-reviewed Peak scope migration's two inbox function
 // patches + its unchanged control-column DDL; no Peak claims/worker are run.
 const migration=file("deploy/farm-v2-api/migrations/peak-mail-scope-v1-up.sql");
 const control=migration.match(/ ALTER TABLE farm_v2_rank.reward_mail_control[\s\S]*?peak_mail_send_requires_claim CHECK\(NOT peak_send_enabled OR peak_claim_enabled\);/)[0];
 const patch=migration.slice(migration.indexOf(" p:=to_regprocedure('farm_v2_rank.authorize_reward_mail"),migration.indexOf("END $peak_mail_scope$;"));
 await db.exec(control);
 await db.exec("DO $peak_mail_scope$ DECLARE p oid; source text; BEGIN\n"+patch+"END $peak_mail_scope$;");

 }
 // Only local schema-compatible pre-frozen receipts. Neither ranking nor
 // membership/admission is repeated. Original protected inbox is unmodified.
 await db.exec(`
 create schema farm_v2_terrace;create schema farm_v2_terrace_sealed_private;
 create function public.farm_v2_resolve_verified_wallet_owner(text) returns uuid language sql stable as 'select auth_user_id from core.users where auth_user_id::text=$1 and status=''active''';
 create function farm_v2_terrace.freeze_craft_week_v1(date) returns jsonb language sql as 'select null::jsonb';
 create function farm_v2_terrace.freeze_harmony_membership_v1(date) returns jsonb language sql as 'select null::jsonb';
 create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'IMMUTABLE'; end$$;
 create table farm_v2_terrace.craft_week_snapshot_v1(week date primary key,cutoff timestamptz,source_sha256 text,places jsonb);
 create table farm_v2_terrace.harmony_membership_frozen_v1(week date primary key,cutoff timestamptz,source_sha text,harmony_sha text,break_sha text,members jsonb);
 create table farm_v2_terrace.harmony_week_frozen_v1(week date primary key,cutoff timestamptz,sha256 text,ranking jsonb);
 create table farm_v2_terrace.break_week_snapshot_v1(week date primary key,cutoff timestamptz,snapshot_sha256 text);
 `);
 for (const [table,trigger] of [['craft_week_snapshot_v1','craft_week_snapshot_immutable_v1'],['harmony_membership_frozen_v1','harmony_membership_frozen_immutable_v1'],['harmony_week_frozen_v1','harmony_week_frozen_immutable_v1'],['break_week_snapshot_v1','break_snapshot_immutable']])
 await db.exec(`create trigger ${trigger} before update or delete or truncate on farm_v2_terrace.${table} for each statement execute function farm_v2_terrace.break_snapshot_no_edit_v1()`);
 const recipe=file("docs/sql/candidates/terrace-approved-rank-payout-delta.candidate.sql").match(/CREATE FUNCTION farm_v2_terrace_sealed_private.approved_rank_award_v1[\s\S]*?\$recipe\$;/)[0];
 await db.exec(recipe);
 await db.exec("set farm_v2.terrace_board_payout_install='reviewed-candidate'");
 if(process.env.PEAK_SCOPE_ABI==='1'){
  const guard=source=>{const at=source.indexOf(" OR ((SELECT count(*) FROM (VALUES\n  ('core.inbox_enqueue"); return source.slice(at,source.indexOf(" OR EXISTS(SELECT FROM (VALUES ('anon')",at));};
  const sameGuard=guard(sql);
  assert.ok(sameGuard.includes("93e06f18960f1a23c84220237a8783dbbc15da71db7163ec0616a265c6a3ba46"));
  assert.equal(guard(file("docs/sql/candidates/terrace-approved-rank-payout-delta.candidate.sql")),sameGuard);
  const allowed=await scalar("select not ("+sameGuard.trim().slice(3)+")");
  assert.equal(allowed,true);
 }
 await db.exec(sql);
 const people=[1,2,3,4].map(i=>'a1000000-0000-4000-8000-00000000000'+i);
 const [a,b,c,d]=people, team='b1000000-0000-4000-8000-000000000001';
 const week='2026-11-30',cut='2026-12-07 05:00+08';
 await db.exec(`insert into farm_v2_rank.control values(true); insert into farm_v2_rank.reward_mail_control(send_enabled,claim_enabled) values(true,true);
 insert into core.mail_asset_catalog values('farm_v2.rank_reward_bundle_v1','farm_v2','farm_v2',1);`);
 for(const u of people) await db.exec(`insert into core.users values(gen_random_uuid(),'${u}','active');
 insert into farm_v2_rank.participants values('${u}');
 insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 values('${u}','{}','{}','{}','{}','{}');`);
 const craft=(actorId,place,score,exactTie=false)=>({actorId,teamId:team,place,score,exactTie});
 const harmony=(actorId,hits,eligible)=>({actorId,teamId:team,place:1,score:111000,joinedAt:'2026-12-01 08:00+08',markHits:hits,tenureMet:true,markHitsMet:eligible,membershipEligible:eligible});
 await db.query("insert into farm_v2_terrace.craft_week_snapshot_v1 values($1,$2,repeat('a',64),$3)",[week,cut,JSON.stringify([craft(a,1,105),craft(b,2,100),craft(c,3,99)])]);
 await db.query("insert into farm_v2_terrace.harmony_week_frozen_v1 values($1,$2,repeat('b',64),$3)",[week,cut,JSON.stringify([{teamId:team,place:1,value:111000}])]);
 await db.query("insert into farm_v2_terrace.break_week_snapshot_v1 values($1,$2,repeat('c',64))",[week,cut]);
 await db.query("insert into farm_v2_terrace.harmony_membership_frozen_v1 values($1,$2,repeat('d',64),repeat('b',64),repeat('c',64),$3)",[week,cut,JSON.stringify([harmony(a,10,true),harmony(d,9,false)])]);
 const queue=(board,u,w=week)=>scalar(`select farm_v2_terrace_sealed_private.queue_cutoff_board_mail_v1('${board}','${w}','${u}')`);
 assert.equal(await scalar("select has_function_privilege('farm_v2_runtime','farm_v2_terrace_sealed_private.queue_cutoff_board_mail_v1(text,date,uuid)','EXECUTE')"),false);
 assert.equal(await queue('craft',c),null); assert.equal(await queue('harmony',d),null); assert.equal(await queue('harmony',c),null);
 await db.query("insert into farm_v2_terrace.craft_week_snapshot_v1 values($1,$2,repeat('e',64),$3)",['2026-11-23','2026-11-30 05:00+08',JSON.stringify([craft(a,1,105),craft(b,2,100,true)])]);
 assert.equal(await queue('craft',a,'2026-11-23'),null);
 assert.equal(await queue('craft',a,'2026-11-16'),null);
 if(process.env.PEAK_SCOPE_ABI==='1'){
  await db.exec('update farm_v2_rank.reward_mail_control set send_enabled=false,claim_enabled=false,peak_send_enabled=true,peak_claim_enabled=true');
  assert.equal(await queue('craft',a),null); assert.equal(await queue('harmony',a),null);
  await db.exec('update farm_v2_rank.reward_mail_control set send_enabled=true,claim_enabled=true');
 }
 const aa=await queue('craft',a),bb=await queue('craft',b),hh=await queue('harmony',a);
 assert.ok(aa&&bb&&hh&&aa!==hh); assert.equal(await queue('craft',a),aa); assert.equal(await queue('harmony',a),hh);
 async function claim(who,mail){ await db.query("select set_config('qa.auth_uid',$1,false)",[who]);return scalar(`select public.inbox_action('claim','${mail}')`); }
 assert.equal((await claim(b,aa)).status,"not_found");
 if(process.env.PEAK_SCOPE_ABI==='1'){
   await db.exec("update farm_v2_rank.reward_mail_control set send_enabled=false,claim_enabled=false,peak_send_enabled=true,peak_claim_enabled=true");
   assert.equal((await claim(a,aa)).status,"partial_failure");
   assert.equal(await scalar("select count(*)::int from farm_v2_rank.reward_mail_grants"),0);
   await db.exec("update farm_v2_rank.reward_mail_control set send_enabled=true,claim_enabled=true");
 }
 await db.exec(`create function public.qa_abort_material() returns trigger language plpgsql as $$begin if new.user_id='${b}' and new.warehouse_state<>old.warehouse_state then raise exception 'FORCED_MATERIAL_WRITE';end if;return new;end$$;
 create trigger qa_abort_material before update on public.farm_v2_player_state for each row execute function public.qa_abort_material();`);
 assert.equal((await claim(b,bb)).status,"partial_failure");
 assert.equal(await scalar(`select count(*)::int from public.farm_v2_terrace_fruit_grants where user_id='${b}'`),0);
 assert.equal(await scalar(`select count(*)::int from farm_v2_rank.reward_mail_grants where recipient='${b}'`),0);
 assert.equal(await scalar(`select count(*)::int from core.mail_attachments where message_id='${bb}' and claimed_at is not null`),0);
 await db.exec("drop trigger qa_abort_material on public.farm_v2_player_state");
 assert.equal((await claim(b,bb)).status,"claimed"); assert.equal((await claim(a,aa)).status,"claimed"); assert.equal((await claim(a,hh)).status,"claimed");
 assert.equal((await claim(a,aa)).status,"claim_not_required"); assert.equal((await claim(a,hh)).status,"claim_not_required");
 const amounts=await db.query("select zhu,bodhi,creation from public.farm_v2_terrace_fruit_grants order by source");
 assert.deepEqual(amounts.rows.map(x=>[x.zhu,x.bodhi,x.creation]),[[60,30,10],[50,25,8],[30,15,5]]);
 const mats=await db.query("select warehouse_state#>'{workshop,materials}' materials from public.farm_v2_player_state where user_id in ($1,$2) order by user_id",[a,b]);
 assert.deepEqual(mats.rows.map(x=>x.materials),[{'蘊靈砂':10,'九霄玉髓':7},{'蘊靈砂':9,'九霄玉髓':6}]);
 console.log((process.env.PEAK_SCOPE_ABI==='1'? "TERRACE_CUTOFF_BOARD_PAYOUT_PEAK_ABI_DELTA_PASS":"TERRACE_CUTOFF_BOARD_PAYOUT_DELTA_PASS")+" (original protected inbox, local pre-frozen fixture, 3 claims, eligibility, replay, atomic fruit/material rollback; no hosted DB)");
} catch(e) { console.error(e.message,e.code,e.where,e.query); process.exitCode=1; } finally {await db.close();}
