import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [actor,captain,member,team,op,teamB,capB,teamD,capD]=[1,2,3,4,5,11,12,13,14].map(id),week='2026-12-21',term='2026-12-21 00:00:00Z';
const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const base=readFileSync(new URL('./verify-random-dual-db-seat-diff.pglite.mjs',import.meta.url),'utf8').match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];
const fixture=base.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k]));
const pick=async(enabled)=> (await db.query('select * from farm_v2_terrace.pick_native_random_candidate_v1($1,$2,$3)',[actor,week,enabled])).rows;
try{
 await db.exec(fixture);await db.exec('create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text)');
 await db.exec(read('0015_farm_v2_terrace_random_recovery.candidate.sql'));await db.exec(read('0014_farm_v2_terrace_native_random_roster.candidate.sql'));
 const add=async(t,cap,n)=>{
  await db.query('insert into farm_v2_terrace.team_weeks_v1 values($1,$2)',[week,t]);await db.query('insert into farm_v2_terrace.ordinary_team_identity_v1 values($1,$2)',[week,t]);
  await db.query("insert into farm_v2_terrace.team_seats_v1 select $1::date,$2::uuid,g,case when g=1 then 'captain' else 'general' end,g,case when g=1 then $3::uuid when g<=$4 then gen_random_uuid() end,case when g<=$4 then 1 end,case when g<=$4 then $5::timestamptz end from generate_series(1,50) g",[week,t,cap,n,term]);
  await db.query('insert into farm_v2_terrace.random_opt_in_v1 values($1,$2,$3,$4,true)',[week,t,cap,term]);
 };
 await add(teamB,capB,3);await add(teamD,capD,1);
 assert.equal((await pick(false))[0].team_id,team,'ordinary smallest eligible roster wins');assert.deepEqual(await pick(true),[],'Name Deed authority missing is not a fake priority');
 await db.exec("create function farm_v2_terrace.break_snapshot_no_edit_v1() returns trigger language plpgsql as 'begin raise exception ''immutable fixture''; end'");await db.exec(read('terrace-name-deed-authority.candidate.sql'));
 // Local pre-existing deed fixture; purchase authority is separately already tested.
 await db.query("insert into farm_v2_terrace.name_deed_ownership_v1 values($1,'approved-deed','approved-deed',$2,$3)",[capD,id(90),term]);
 await db.query("insert into farm_v2_terrace.name_deed_week_assignment_v1 values($1,$2,$3,'approved-deed',$4,$4)",[week,teamD,capD,term]);
 assert.equal((await pick(false))[0].team_id,team);const priority=(await pick(true))[0];assert.equal(priority.team_id,teamD);assert.equal(priority.is_name_deed,true);assert.equal(priority.active_count,1);
 await db.query("update farm_v2_terrace.team_seats_v1 set seated_at=seated_at+interval '1 second' where team_id=$1 and role='captain'",[teamD]);
 assert.equal((await pick(true))[0].team_id,team,'stale captain tenure cannot supply deed priority');
 assert.equal((await db.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.pick_native_random_candidate_v1(uuid,date,boolean)','EXECUTE') ok")).rows[0].ok,false);
 console.log('TERRACE_NATIVE_APPROVED_RANDOM_PRIORITY_PASS');
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where}));process.exitCode=1;}finally{await db.close();}
