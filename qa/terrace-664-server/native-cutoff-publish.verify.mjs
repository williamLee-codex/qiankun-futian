import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const sql=readFileSync("docs/sql/candidates/terrace-craft-cutoff-native.candidate.sql","utf8");
const cache=process.env.LOCAL_RANK_PAYOUT_SOURCE_CACHE?JSON.parse(readFileSync(process.env.LOCAL_RANK_PAYOUT_SOURCE_CACHE,"utf8")):{};
const src=(ref,p)=>cache[p]??execFileSync("git",["show",ref+":"+p],{encoding:"utf8",maxBuffer:4000000});
const old=src("8e6a0971","deploy/farm-v2-api/migrations/terrace-seat-mark-law-v1-up.sql");
const event=readFileSync("docs/sql/candidates/terrace-explicit-event-forward-closed.candidate.sql","utf8");
function extract(source,name) {
 const escaped=name.replaceAll(".","\\.");
 return source.match(new RegExp("^CREATE FUNCTION "+escaped+"\\(.*?\\bAS (\\$[A-Za-z_]+\\$)\\s*.*?\\1;","ms"))[0];
}
async function scalar(query){return Object.values((await db.query(query)).rows[0])[0];}
try {
 await db.exec(`
 create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
 create schema farm_v2_terrace;
 create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
 create table farm_v2_terrace.team_seats_v1(week date,team_id uuid,seat_no smallint,occupant_id uuid,seated_at timestamptz);
 create table farm_v2_terrace.mutation_receipts_v1(actor_id uuid,request_key text,week date,team_id uuid,operation text,receipt jsonb,primary key(actor_id,request_key));
 create table farm_v2_terrace.native_seat_mark_entries_v1(actor_id uuid,request_key text,week date,team_id uuid,seat_no smallint,day date,marks int,earned_at timestamptz,beneficiary_at_award uuid,source_kind text,primary key(actor_id,request_key,seat_no));
 create table farm_v2_terrace.native_seat_mark_closures_v1(week date,team_id uuid,day date,seat_no smallint,recipient uuid,marks bigint,cutoff_at timestamptz,primary key(week,team_id,day,seat_no));
 create table farm_v2_terrace.native_event_interactions_v1(actor_id uuid,request_key text,week date,team_id uuid,day date,tier text,occurred_at timestamptz,primary key(actor_id,request_key));
 create table farm_v2_terrace.native_event_mark_settlements_v1(actor_id uuid,request_key text,week date,team_id uuid,code text,occurrence uuid,credited smallint,primary key(actor_id,request_key));
 create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as $$begin raise exception 'TERRACE_BREAK_SNAPSHOT_IMMUTABLE'; end$$;
 create trigger native_seat_mark_entries_immutable_v1 before update or delete or truncate on farm_v2_terrace.native_seat_mark_entries_v1 for each statement execute function farm_v2_terrace.break_snapshot_no_edit_v1();
 create trigger native_seat_mark_closures_immutable_v1 before update or delete or truncate on farm_v2_terrace.native_seat_mark_closures_v1 for each statement execute function farm_v2_terrace.break_snapshot_no_edit_v1();
 create trigger native_interaction_immutable_v1 before update or delete or truncate on farm_v2_terrace.native_event_interactions_v1 for each statement execute function farm_v2_terrace.break_snapshot_no_edit_v1();
 create trigger native_event_mark_receipt_immutable_v1 before update or delete or truncate on farm_v2_terrace.native_event_mark_settlements_v1 for each statement execute function farm_v2_terrace.break_snapshot_no_edit_v1();
 `);
 // Reuse the original functions, but do not run the already passed mark law.
 await db.exec(extract(old,"farm_v2_terrace.close_native_seat_mark_days_v1"));
 await db.exec(extract(old,"farm_v2_terrace.guard_native_seat_mark_transfer_v1"));
 await db.exec("create trigger native_seat_mark_transfer_v1 before update or delete on farm_v2_terrace.team_seats_v1 for each row execute function farm_v2_terrace.guard_native_seat_mark_transfer_v1()");
 await db.exec(extract(event,"farm_v2_terrace.native_event_mark_outcome_v1"));
 await db.exec("set farm_v2.terrace_craft_cutoff_install='reviewed-candidate'");
 await db.exec(sql);

 // This test exercises actual craft cutoff -> actual protected mail enqueue.
 // The other freeze contracts are installed verbatim for the Harmony path below.
 const historical=src("0574d75b","qa/terrace-664-server/break-common-mail.pg16.sql");
 await db.exec(historical.split(/^\\ir /m)[0]);
 await db.exec(src("5252aad","lib/db/migrations/0002_farm_v2_game_baseline.sql"));
 await db.exec(src("5252aad","lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql"));
 const original=src("5252aad","artifacts/api-server/docs/sql/original-0051-recovery/rank-mail/0025-formal-guarded.sql");
 for(const name of ["farm_v2_rank.authorize_reward_mail","core.inbox_enqueue","farm_v2_rewards.rank_inbox_grant","public.inbox_action"]){
   const escape=name.replaceAll(".","\\."); const match=original.match(new RegExp("^CREATE (?:OR REPLACE )?FUNCTION "+escape+"\\(.*?\\bAS (\\$[A-Za-z_]+\\$)\\s*.*?\\1;","ms"));assert.ok(match);await db.exec(match[0]);
 }
 const read=p=>readFileSync("docs/sql/candidates/"+p,"utf8");
 await db.exec("create schema farm_v2_terrace_sealed_private;create function public.farm_v2_resolve_verified_wallet_owner(text) returns uuid language sql stable as 'select auth_user_id from core.users where auth_user_id::text=$1 and status=''active'''");
 // Exact frozen relations required by payout preflight and Harmony below.
 await db.exec("create table farm_v2_terrace.harmony_membership_frozen_v1(week date primary key,cutoff timestamptz,harmony_sha text,break_sha text,source_sha text,members jsonb);create table farm_v2_terrace.harmony_week_frozen_v1(week date primary key,cutoff timestamptz,finalized_at timestamptz,ranking jsonb,sha256 text);create table farm_v2_terrace.break_week_snapshot_v1(week date primary key,cutoff timestamptz,sealed_at timestamptz,receipt_count bigint,snapshot_sha256 text)");
 for(const [table,trigger] of [["harmony_membership_frozen_v1","harmony_membership_frozen_immutable_v1"],["harmony_week_frozen_v1","harmony_week_frozen_immutable_v1"],["break_week_snapshot_v1","break_snapshot_immutable"]])await db.exec(`create trigger ${trigger} before update or delete or truncate on farm_v2_terrace.${table} for each statement execute function farm_v2_terrace.break_snapshot_no_edit_v1()`);
 for(const [source,name] of [[src("a1c9a92","deploy/farm-v2-api/migrations/terrace-break-week-snapshot-v1-up.sql"),"freeze_break_week_v1"],[read("terrace-harmony-name-deed-freeze.candidate.sql"),"freeze_harmony_name_deed_week_v1"],[read("terrace-harmony-membership-cutoff.candidate.sql"),"freeze_harmony_membership_v1"]]){
   const definition=source.match(new RegExp("CREATE FUNCTION farm_v2_terrace\\."+name+"[\\s\\S]*?\\$freeze\\$;"))[0];
   await db.exec(definition);await db.exec(`revoke all on function farm_v2_terrace.${name}(date) from public,anon,authenticated,service_role,farm_v2_runtime`);
 }
 await db.exec(read("terrace-approved-rank-payout-delta.candidate.sql").match(/CREATE FUNCTION farm_v2_terrace_sealed_private.approved_rank_award_v1[\s\S]*?\$recipe\$;/)[0]);
 await db.exec("set farm_v2.terrace_board_payout_install='reviewed-candidate'");await db.exec(read("terrace-cutoff-board-payout.candidate.sql"));
 await db.exec("set farm_v2.terrace_native_cutoff_publish_install='reviewed-candidate'");await db.exec(read("terrace-native-cutoff-publish-closed.candidate.sql"));
 const a="a1000000-0000-4000-8000-000000000001",b="a1000000-0000-4000-8000-000000000002", team="b1000000-0000-4000-8000-000000000001",week="2026-11-30";
 await db.exec("insert into farm_v2_rank.control values(true);insert into farm_v2_rank.reward_mail_control values(true,true)");
 for(const u of [a,b])await db.query("insert into core.users values(gen_random_uuid(),$1,'active');",[u]);
 for(const u of [a,b])await db.query("insert into farm_v2_rank.participants values($1)",[u]);
 await db.query("insert into farm_v2_terrace.team_weeks_v1 values($1,$2)",[week,team]);
 const publish=()=>scalar("select farm_v2_terrace_sealed_private.publish_native_cutoff_board_v1('craft','2026-11-30')");
 assert.equal((await publish()).status,"paused");await db.exec("update farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 set craft_enabled=true");
 assert.equal((await scalar("select farm_v2_terrace_sealed_private.publish_native_cutoff_board_v1('harmony','2026-11-30')")).status,"paused");
 // Unlike the earlier payout test, no frozen place/award is seeded. Source
 // fixtures are the native tap receipts and daily mark-closure ledger.
 for(let day=0;day<7;day++){
  const ds=(await db.query("select ($1::date+$2::int)::text AS day_key",[week,day])).rows[0].day_key;
  for(const [u,seat,n] of [[a,1,5],[b,2,day===6?3:5]]){
   for(let i=0;i<3;i++){
    const key=`fixture:${day}:${i}`;await db.query("insert into farm_v2_terrace.mutation_receipts_v1 values($1,$2,$3,$4,'tap',jsonb_build_object('status','ok','marks',$5::int))",[u,key,week,team,n]);
    await db.query("insert into farm_v2_terrace.native_seat_mark_entries_v1 values($1,$2,$3,$4,$5,$6,$7,($6::date+time '12:00') at time zone 'Asia/Taipei',$1,'tap')",[u,key,week,team,seat,ds,n]);
   }
   await db.query("insert into farm_v2_terrace.native_seat_mark_closures_v1 values($1,$2,$3,$4,$5,$6,($3::date+1+time '05:00') at time zone 'Asia/Taipei')",[week,team,ds,seat,u,n*3]);
  }
 }
 assert.equal(await scalar("select count(*)::int from farm_v2_terrace.craft_week_snapshot_v1"),0);
 await db.exec("insert into core.mail_asset_catalog values('farm_v2.rank_reward_bundle_v1','farm_v2','farm_v2',1)");
 const result=await publish();assert.equal(result.status,"ready");assert.equal(result.accepted,1);assert.equal(result.attempted,1);assert.deepEqual(await publish(),result);
 assert.equal(await scalar("select count(*)::int from core.mail_messages"),1);assert.equal(await scalar("select count(*)::int from farm_v2_rank.reward_mail_intents"),1);assert.equal(await scalar("select count(*)::int from farm_v2_rank.reward_mail_grants"),0);
 const intent=(await db.query("select recipient,bundle from farm_v2_rank.reward_mail_intents")).rows[0];assert.equal(intent.recipient,a);assert.equal(intent.bundle.place,1);assert.equal(intent.bundle.score,105);assert.deepEqual(intent.bundle.fruit,{zhu:60,bodhi:30,creation:10});
 assert.equal(await scalar("select has_function_privilege('farm_v2_runtime','farm_v2_terrace_sealed_private.publish_native_cutoff_board_v1(text,date)','EXECUTE')"),false);
 await db.exec("update farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 set craft_enabled=false");assert.equal((await publish()).status,"paused");
 console.log("NATIVE_CRAFT_CUTOFF_TO_MAIL_DIFF_PASS",JSON.stringify({rawNativeReceiptsFixtureOnly:true,actualRank:1,score:105,belowThresholdExcluded:true,protectedMail:1,replay:true,claimNotRepeated:true,gateClosed:true}));

 // New Harmony publication test uses raw counter, per-hit and admission facts;
 // not one pre-frozen Harmony, break, membership or Name Deed podium row.
 const hw='2026-11-23';
 await db.exec(`
 alter table farm_v2_terrace.mutation_receipts_v1 add column layer smallint not null default 1;
 create table farm_v2_terrace.live_tiles_v1(week date,team_id uuid,slot int,primary key(week,team_id,slot));
 create table farm_v2_terrace.live_tile_geometry_v1(week date,team_id uuid,slot int,primary key(week,team_id,slot));
 create table farm_v2_terrace.personal_score_receipts_v1(actor_id uuid,request_key text,team_id uuid,week date,day date,daily_ordinal smallint,weekly_ordinal smallint,layer smallint,effective_base_breaks int,primary key(actor_id,request_key));
 create table farm_v2_terrace.break_score_occurrence_v1(actor_id uuid,request_key text,occurred_at timestamptz,primary key(actor_id,request_key));
 create table farm_v2_terrace.break_week_places_v1(week date,actor_id uuid,team_id uuid,place int,score bigint,attained_at timestamptz,exact_tie bool,approved_top_ten_threshold int,primary key(week,actor_id));
 create table farm_v2_terrace.harmony_time_weeks_v1(week date primary key,registered_at timestamptz);
 create table farm_v2_terrace.harmony_membership_weeks_v1(week date primary key,registered_at timestamptz);
 create table farm_v2_terrace.harmony_score_reached_v1(week date,team_id uuid,value bigint,reached_at timestamptz,primary key(week,team_id,value));
 create table farm_v2_terrace.board_source_epochs_v1(week date primary key,canonical_source_version text);
 create table farm_v2_terrace.board_team_scores_v1(week date,team_id uuid,team_name text,harmony bigint,primary key(week,team_id));
 create table farm_v2_terrace.live_team_scores_v1(week date,team_id uuid,harmony bigint,primary key(week,team_id));
 create table farm_v2_terrace.weekly_team_identity_v1(week date,team_id uuid,name_key text,display_name text,primary key(week,team_id));
 create table farm_v2_terrace.name_deed_finalized_harmony_evidence_v1(week date,team_id uuid,name_key text,place smallint,board text,settlement_sha text,finalized_at timestamptz,primary key(week,team_id));
 create table farm_v2_terrace.team_admission_receipts_v1(week date,team_id uuid,actor_id uuid,lane smallint,seat_no smallint,primary key(week,actor_id,lane));
 create table farm_v2_terrace.harmony_membership_events_v1(event_id bigint generated always as identity primary key,week date,team_id uuid,actor_id uuid,seat_no smallint,lane smallint,event_kind text,seated_at timestamptz,occurred_at timestamptz);
 insert into farm_v2_terrace.harmony_time_weeks_v1 values('${hw}','2026-11-22 05:00+08');
 insert into farm_v2_terrace.harmony_membership_weeks_v1 values('${hw}','2026-11-22 05:00+08');
 insert into farm_v2_terrace.team_weeks_v1 values('${hw}','${team}');
 insert into farm_v2_terrace.board_source_epochs_v1 values('${hw}','native-terrace-counters-v1');
 insert into farm_v2_terrace.weekly_team_identity_v1 values('${hw}','${team}','harmony-qa','Harmony QA');
 insert into farm_v2_terrace.board_team_scores_v1 values('${hw}','${team}','Harmony QA',111000);
 insert into farm_v2_terrace.live_team_scores_v1 values('${hw}','${team}',111000);
 insert into farm_v2_terrace.harmony_score_reached_v1 values('${hw}','${team}',111000,'2026-11-29 12:00+08');
 insert into farm_v2_terrace.live_tiles_v1 select '${hw}','${team}',n from generate_series(1,664)n;
 insert into farm_v2_terrace.live_tile_geometry_v1 select '${hw}','${team}',n from generate_series(1,664)n;
 `);
 for(const [u,seat,hits] of [[a,1,10],[b,2,9]]){
  const joined='2026-11-23 08:10+08';
  await db.query("insert into farm_v2_terrace.team_admission_receipts_v1 values($1,$2,$3,1,$4)",[hw,team,u,seat]);
  await db.query("insert into farm_v2_terrace.harmony_membership_events_v1(week,team_id,actor_id,seat_no,lane,event_kind,seated_at,occurred_at) values($1,$2,$3,$4,1,'join',$5,$5)",[hw,team,u,seat,joined]);
  for(let i=0;i<hits;i++){
   const day=(await db.query("select ($1::date+$2::int)::text AS day_key",[hw,Math.floor(i/3)])).rows[0].day_key;
   const key='harmony-raw:'+i,at=day+' 12:00+08';
   await db.query("insert into farm_v2_terrace.mutation_receipts_v1(actor_id,request_key,week,team_id,operation,receipt,layer) values($1,$2,$3,$4,'tap',jsonb_build_object('status','ok','kind','mark'),1)",[u,key,hw,team]);
   await db.query("insert into farm_v2_terrace.personal_score_receipts_v1 values($1,$2,$3,$4,$5,$6,$7,1,30)",[u,key,team,hw,day,i%3+1,i+1]);
   await db.query("insert into farm_v2_terrace.break_score_occurrence_v1 values($1,$2,$3)",[u,key,at]);
  }
 }
 await db.exec("update farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 set harmony_enabled=true");
 const hpub=()=>scalar("select farm_v2_terrace_sealed_private.publish_native_cutoff_board_v1('harmony','2026-11-23')");
 assert.equal(await scalar("select count(*)::int from farm_v2_terrace.harmony_week_frozen_v1"),0);assert.equal(await scalar("select count(*)::int from farm_v2_terrace.break_week_snapshot_v1"),0);assert.equal(await scalar("select count(*)::int from farm_v2_terrace.harmony_membership_frozen_v1"),0);
 const hr=await hpub();if(hr.status!=="ready")console.log("HARMONY_DIAG",hr);assert.equal(hr.status,"ready");assert.equal(hr.accepted,1);assert.deepEqual(await hpub(),hr);
 const hi=(await db.query("select recipient,bundle from farm_v2_rank.reward_mail_intents where delivery_key like 'farm_v2.terrace.cutoff:harmony:%'")).rows;assert.equal(hi.length,1);assert.equal(hi[0].recipient,a);assert.equal(hi[0].bundle.score,111000);assert.deepEqual(hi[0].bundle.fruit,{zhu:30,bodhi:15,creation:5});
 assert.equal(await scalar("select receipt_count::int from farm_v2_terrace.break_week_snapshot_v1"),19);
 const hm=(await db.query("select members from farm_v2_terrace.harmony_membership_frozen_v1")).rows[0].members;assert.equal(hm.find(x=>x.actorId===a).markHits,10);assert.equal(hm.find(x=>x.actorId===b).membershipEligible,false);
 assert.equal(await scalar("select count(*)::int from core.mail_messages"),2);
 await db.exec("update farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 set harmony_enabled=false");
 console.log("NATIVE_HARMONY_CUTOFF_TO_MAIL_DIFF_PASS",JSON.stringify({rawNativeFactsFixtureOnly:true,actualHarmonyRank:1,score:111000,actualBreakCutoffReceipts:19,actualMembershipEligible10:true,excluded9:true,protectedMail:1,replay:true,claimNotRepeated:true,gateClosed:true}));
} catch(e) {console.error(e.message,e.code,e.where,e.query);process.exitCode=1;} finally {await db.close();}
