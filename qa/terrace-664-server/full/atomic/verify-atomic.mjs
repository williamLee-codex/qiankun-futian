
import fs from 'node:fs';import assert from 'node:assert/strict';
import {PGlite} from '../.terrace-break-839/embedded/package/dist/index.js';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8').replace(/^\\set[^\n]*\n?/gm,'');
const net=(s)=>s.replaceAll("inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet","inet_server_addr() IS NOT NULL").replaceAll("inet_server_addr()='127.0.0.1'::inet","inet_server_addr() IS NULL");
const db=new PGlite();
try{
 await db.waitReady;
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE terrace_tap_worker_qa NOLOGIN; SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'");
 await db.exec(net(read('../.terrace-break-839/original/handoff/release-preflight/source/artifacts/api-server/docs/sql/terrace/terrace-progression.sql')));
 await db.exec(net(read('../.terrace-break-839/break-native.sql')));
 const chest=read('./chest-source.sql');
 // Both exact upstream SQL packages have mutually exclusive isolated database names.
 // Here use the joint allow-list under the already-created synthetic spirit schema.
 const joint=chest.replace("current_database()<>'terrace_chest_qa'","(current_database()<>'postgres' OR NOT terrace_spirit_qa.isolated())");
 assert.notEqual(joint,chest);
 await db.exec(net(joint));
 const proof=read('./atomic.test.sql');
 await assert.rejects(db.exec(proof),/TERRACE_TAP_MISSING/);await db.exec('rollback');
 console.log('RED expected: missing integrated transaction');
 if(process.argv.includes('--red-only'))process.exitCode=0;
 else{
  const sql=read('./atomic.sql');
  await assert.rejects(db.exec(sql),/TERRACE_TAP_QA_ONLY/);await db.exec('rollback');
  console.log('PASS unmodified SQL refuses non-loopback');
  const adapted=net(sql);assert.notEqual(adapted,sql);
  await db.exec(adapted);await db.exec(proof);
  console.log('GREEN: same transaction persists damage, scores and sealed personal chest; invalid targets, rerolls, legacy backfill and event drops rejected; forced post-award rollback and retry verified.');
 }
}catch(e){console.error('FAIL',e.code??'',e.message,e.where??'',e.position??'');process.exitCode=1}finally{await db.close()}
