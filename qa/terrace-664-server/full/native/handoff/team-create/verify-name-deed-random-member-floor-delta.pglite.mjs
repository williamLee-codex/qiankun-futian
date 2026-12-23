import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');const [actor,captain,member,team,op,attempt]=[1,2,3,4,5,6].map(id),week='2026-12-21',term='2026-12-21 00:00:00Z';
const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const base=readFileSync(new URL('./verify-random-dual-db-seat-diff.pglite.mjs',import.meta.url),'utf8').match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];const fixture=base.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k]));
const one=async(q,v=[])=> (await db.query(q,v)).rows[0].out;
const reserve=()=>one("select farm_v2_terrace.reserve_random_dual_db_intent_v1($1,$2,$3,'test',$4,$5,$6,$7) out",[op,actor,attempt,week,team,captain,term]);
const lock=()=>db.query("select * from farm_v2_terrace.lock_random_dual_db_seat_v1($1,'core-receipt-fixture')",[op]).then(r=>r.rows);
try{
 await db.exec(fixture);await db.exec('create table public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text);create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text)');
 await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,'test','POST:/farm/v2/terrace/team/match','OPEN')",[attempt,actor]);
 await db.exec(read('0015_farm_v2_terrace_random_recovery.candidate.sql'));await db.exec(read('0014_farm_v2_terrace_native_random_roster.candidate.sql'));
 await db.exec("set farm_v2.terrace_random_admission_install='reviewed-candidate'");await db.exec(read('farm-terrace-random-dual-db-admission.candidate.sql'));
 await db.exec("update farm_v2_terrace.random_dual_db_admission_gate_v1 set enabled=true;update farm_v2_terrace.team_seats_v1 set occupant_id=null,occupant_team_lane=null,seated_at=null where seat_no=2");
 assert.equal((await reserve()).status,'not_available','one-member ordinary team must remain rejected');
 await db.exec("create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as 'begin raise exception ''immutable fixture''; end'");await db.exec(read('terrace-name-deed-authority.candidate.sql'));
 await db.exec('create table farm_v2_terrace.name_deed_purchase_gate_v1(singleton boolean primary key,enabled boolean);insert into farm_v2_terrace.name_deed_purchase_gate_v1 values(true,false)');
 // Existing deed purchase is already covered by its own proof. Only this local
 // class/seat delta is exercised; no new wallet or Core transaction is simulated.
 await db.query("insert into farm_v2_terrace.name_deed_ownership_v1 values($1,'approved','Approved',$2,$3)",[captain,id(90),term]);await db.query("insert into farm_v2_terrace.name_deed_week_assignment_v1 values($1,$2,$3,'approved',$4,$4)",[week,team,captain,term]);
 assert.equal((await reserve()).status,'not_available','closed deed gate cannot admit one-member team');
 await db.exec('update farm_v2_terrace.name_deed_purchase_gate_v1 set enabled=true');const r=await reserve();assert.equal(r.status,'reserved_intent');assert.equal(r.receipt,'reserve:'+op);
 await db.query("select farm_v2_terrace.record_random_recovery_step_v1($1,'core_existing','core','core-receipt-fixture')",[op]);
 const v=await lock();assert.equal(v.length,1);assert.equal(v[0].seat_no,2);
 await db.exec('update farm_v2_terrace.name_deed_purchase_gate_v1 set enabled=false');assert.deepEqual(await lock(),[],'must recheck deed gate under final locks');
 await db.exec("update farm_v2_terrace.name_deed_purchase_gate_v1 set enabled=true;update farm_v2_terrace.team_seats_v1 set seated_at=seated_at+interval '1 second' where role='captain'");assert.deepEqual(await lock(),[],'stale captain tenure rejected');
 assert.equal(await one("select count(*)::int out from farm_v2_terrace.team_seats_v1 where occupant_id=$1",[actor]),0);
 console.log('TERRACE_NAME_DEED_RANDOM_MEMBER_FLOOR_DELTA_PASS');
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where,detail:e.detail}));process.exitCode=1;}finally{await db.close();}
