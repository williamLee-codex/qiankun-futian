import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');const [team,other,actor]=[1,2,3].map(id);
try{
 await db.exec(`create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;
 create table farm_v2_terrace.team_admission_control_v1(singleton bool primary key,ordinary_create_enabled bool);insert into farm_v2_terrace.team_admission_control_v1 values(true,true);
 create table farm_v2_terrace.team_weeks_v1(week date,team_id uuid,primary key(week,team_id));
 create table farm_v2_terrace.ordinary_team_identity_v1(team_id uuid primary key,week date,display_name text,name_key text,badge smallint,creator_id uuid);
 insert into farm_v2_terrace.team_weeks_v1 values('2026-12-21','${team}'),('2026-12-28','${other}');
 insert into farm_v2_terrace.ordinary_team_identity_v1 values('${team}','2026-12-21','Known','known',1,'${actor}');`);
 await db.exec(readFileSync('docs/sql/candidates/terrace-weekly-identity-live-forward.candidate.sql','utf8'));
 const q=async()=> (await db.query('select week::text,team_id,name_key from farm_v2_terrace.weekly_team_identity_v1 order by week')).rows;
 assert.deepEqual(await q(),[{week:'2026-12-21',team_id:team,name_key:'known'}]);
 assert.equal((await db.query('select ordinary_create_enabled from farm_v2_terrace.team_admission_control_v1')).rows[0].ordinary_create_enabled,true);
 assert.equal((await db.query('select count(*)::int n from farm_v2_terrace.team_weeks_v1')).rows[0].n,2);
 await assert.rejects(db.query("update farm_v2_terrace.team_weeks_v1 set week_name_key='invented',week_display_name='Invented',week_badge=1,week_identity_actor=$1 where week='2026-12-28'",[actor]),/TERRACE_CONTINUATION_RECEIPT_REQUIRED/);
 assert.deepEqual(await q(),[{week:'2026-12-21',team_id:team,name_key:'known'}]);
 await db.query("insert into farm_v2_terrace.ordinary_team_identity_v1 values($1,'2026-12-28','Future','future',2,$2)",[other,actor]);
 assert.deepEqual(await q(),[{week:'2026-12-21',team_id:team,name_key:'known'},{week:'2026-12-28',team_id:other,name_key:'future'}]);
 console.log('WEEKLY_IDENTITY_LIVE_FORWARD_DELTA_PASS');
}catch(e){console.error(e);process.exitCode=1;}finally{await db.close();}
