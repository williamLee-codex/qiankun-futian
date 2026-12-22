import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const sql=readFileSync("docs/sql/candidates/terrace-craft-cutoff-native.candidate.sql","utf8");
const old=execFileSync("git",["show","8e6a0971:deploy/farm-v2-api/migrations/terrace-seat-mark-law-v1-up.sql"],{encoding:"utf8"});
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
 const actor=i=>"a1000000-0000-4000-8000-00000000000"+i;
 const team=i=>"b1000000-0000-4000-8000-00000000000"+i;
 const week="2026-11-30";
 await db.exec(`insert into farm_v2_terrace.team_weeks_v1 values('${week}','${team(1)}'),('${week}','${team(2)}')`);
 const freeze=()=>scalar(`select farm_v2_terrace.freeze_craft_week_v1('${week}')`);
 const tap=async(a,k,t,n)=>db.exec(`insert into farm_v2_terrace.mutation_receipts_v1 values('${actor(a)}','${k}','${week}','${team(t)}','tap',jsonb_build_object('status','ok','marks',${n}))`);
 const entry=async(a,k,t,seat,day,n,beneficiary,kind='tap')=>db.exec(`insert into farm_v2_terrace.native_seat_mark_entries_v1 values('${actor(a)}','${k}','${week}','${team(t)}',${seat},'${day}',${n},'${day} 12:00+08','${actor(beneficiary)}','${kind}')`);
 const close=async(t,seat,day,n,receiver)=>db.exec(`insert into farm_v2_terrace.native_seat_mark_closures_v1 values('${week}','${team(t)}','${day}',${seat},${receiver===null?"NULL":"'"+actor(receiver)+"'"},${n},(('${day}'::date+1)+time '05:00') at time zone 'Asia/Taipei')`);
 await tap(1,'a',1,5);
 assert.equal((await freeze()).status,'source_incomplete');
 await entry(1,'a',1,1,'2026-11-30',5,1);
 assert.equal((await freeze()).status,'seat_days_unclosed');
 await close(1,1,'2026-11-30',5,1);
 for(const [a,k,t,seat,day,n,recipient] of [[2,'b',1,2,'2026-11-30',2,2],[1,'c',1,1,'2026-12-01',4,2],[2,'d',1,2,'2026-12-01',3,null],[1,'e',2,1,'2026-12-01',5,1],[3,'f',1,3,'2026-11-30',4,3],[4,'g',2,2,'2026-11-30',4,4]]){
   await tap(a,k,t,n);await entry(a,k,t,seat,day,n,a);await close(t,seat,day,n,recipient);
 }
 // Actual approved event recipe, fixture receipts already granted by the native
 // producer. The beneficiary can differ from closure recipient after transfer.
 const occurrence="c1000000-0000-4000-8000-000000000001";
 await db.exec(`
 insert into farm_v2_terrace.mutation_receipts_v1 values('${actor(1)}','event','${week}','${team(1)}','event',jsonb_build_object('status','ok','event',jsonb_build_object('sprite_code','initial-05','event_id','${occurrence}')));
 insert into farm_v2_terrace.native_event_interactions_v1 values('${actor(1)}','event','${week}','${team(1)}','2026-12-03','initial','2026-12-03 12:00+08');
 insert into farm_v2_terrace.native_event_mark_settlements_v1 values('${actor(1)}','event','${week}','${team(1)}','initial-05','${occurrence}',2);
 `);
 await entry(1,'event',1,1,'2026-12-03',1,1,'team_event');
 assert.equal((await freeze()).status,'source_incomplete');
 await entry(1,'event',1,2,'2026-12-03',1,2,'team_event');
 await close(1,1,'2026-12-03',1,1);
 await close(1,2,'2026-12-03',1,2);
 const result=await freeze();assert.equal(result.status,'frozen');
 assert.equal(result.entries,9);assert.equal(result.closures,9);
 assert.deepEqual(result.places.map(x=>[x.actorId,x.teamId,x.score,x.place,x.exactTie]),[
 [actor(2),team(1),7,1,false],[actor(1),team(1),6,2,false],[actor(3),team(1),4,3,true],[actor(4),team(2),4,3,true]]);
 assert.deepEqual(await freeze(),result);
 assert.match(result.sha256,/^[a-f0-9]{64}$/);
 assert.equal(await scalar("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.freeze_craft_week_v1(date)','EXECUTE')"),false);
 await assert.rejects(entry(1,'new',1,5,'2026-12-03',1,1),/TERRACE_CRAFT_SOURCE_WEEK_FROZEN/);
 // A closure's old ON CONFLICT DO NOTHING retry remains harmless.
 await db.exec(`insert into farm_v2_terrace.native_seat_mark_closures_v1 values('${week}','${team(1)}','2026-12-03',2,'${actor(2)}',1,'2026-12-04 05:00+08') on conflict do nothing`);
 assert.deepEqual(await freeze(),result);
 console.log("TERRACE_CRAFT_NATIVE_CUTOFF_DELTA_PASS (local immutable receipt fixture; no payout or hosted DB)");
} catch(e) {console.error(e.message,e.code,e.where,e.query);process.exitCode=1;} finally {await db.close();}
