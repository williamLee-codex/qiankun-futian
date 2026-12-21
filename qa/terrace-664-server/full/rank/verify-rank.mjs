
import fs from 'node:fs';import assert from 'node:assert/strict';
import {PGlite} from '../.terrace-break-839/embedded/package/dist/index.js';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8').replace(/^\\set[^\n]*\n?/gm,'');
const net=(s)=>s.replaceAll("inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet","inet_server_addr() IS NOT NULL").replaceAll("inet_server_addr()='127.0.0.1'::inet","inet_server_addr() IS NULL");
const db=new PGlite();
try{
 await db.waitReady;
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE terrace_tap_worker_qa NOLOGIN; CREATE ROLE terrace_rank_break_reader_qa NOLOGIN; CREATE ROLE terrace_rank_break_settler_qa NOLOGIN; SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'");
 await db.exec(net(read('../.terrace-break-839/original/handoff/release-preflight/source/artifacts/api-server/docs/sql/terrace/terrace-progression.sql')));
 await db.exec(net(read('../.terrace-break-839/break-native.sql')));
 const chest=read('./chest-source.sql');
 // Both exact upstream SQL packages have mutually exclusive isolated database names.
 // Here use the joint allow-list under the already-created synthetic spirit schema.
 const joint=chest.replace("current_database()<>'terrace_chest_qa'","(current_database()<>'postgres' OR NOT terrace_spirit_qa.isolated())");
 assert.notEqual(joint,chest);
 await db.exec(net(joint));

 await db.exec(net(read('../.terrace-atomic-848/atomic.sql')));
 const proof=read('./rank.test.sql');
 await assert.rejects(db.exec(proof),/BREAK_RANK_MISSING/);await db.exec('rollback');
 console.log('RED expected: week freeze absent');
 if(!process.argv.includes('--red-only')){
  const sql=read('./rank.sql');
  await assert.rejects(db.exec(sql),/BREAK_RANK_QA_ONLY/);await db.exec('rollback');
  await db.exec(net(sql));
  if(process.argv.includes('--report-red')){await assert.rejects(db.exec(proof),/weekly_report_slice.*does not exist/);await db.exec('rollback');console.log('RED expected: weekly report projection missing');}
  else await db.exec(proof);
  if(!process.argv.includes('--report-red'))console.log('GREEN: live personal scores, tie reviews, Taipei week cutoff, immutable history, late-write prevention, read-role split, no payout.');
 }
}catch(e){console.error('FAIL',e.code??'',e.message,e.where??'',e.position??'');process.exitCode=1}finally{await db.close()}
