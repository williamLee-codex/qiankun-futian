import fs from 'node:fs';
import { PGlite } from './embedded/package/dist/index.js';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8').replace(/^\\set[^\n]*\n?/gm,'');
const db=new PGlite();
try{
 await db.waitReady;
 await db.exec("create role anon; create role authenticated; SET farm_v2.terrace_isolated='synthetic-proof-only'");
 const networkGuard=(s)=>s.replaceAll("inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet","inet_server_addr() IS NOT NULL").replaceAll("inet_server_addr()='127.0.0.1'::inet","inet_server_addr() IS NULL");
 await db.exec(networkGuard(read('./original/handoff/release-preflight/source/artifacts/api-server/docs/sql/terrace/terrace-progression.sql')));
 const proof=read('./break-native.test.sql');
 let red=false;try{await db.exec(proof)}catch(e){red=e.message.includes('SPIRIT_SCHEMA_MISSING');await db.exec('rollback')}
 if(!red)throw Error('Wrong red result');
 console.log('RED: missing candidate schema reproduced');
 const candidate=read('./break-native.sql');
 let denied=false;try{await db.exec(candidate)}catch(e){denied=e.message.includes('TERRACE_SPIRIT_QA_ONLY');await db.exec('rollback')}
 if(!denied)throw Error('Network/loopback guard failed to reject embedded mode');
 console.log('Production-shaped SQL loopback guard rejects embedded environment');
 const adapted=candidate.replaceAll("inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet","inet_server_addr() IS NOT NULL")
 .replaceAll("inet_server_addr()='127.0.0.1'::inet","inet_server_addr() IS NULL");
 if(candidate===adapted)throw Error('Embedded harness did not substitute environment checks');
 await db.exec(adapted); console.log('CANDIDATE LOADED');
 await db.exec(proof);
 console.log('PASS Embedded PostgreSQL functional proof: old layout, four-way, auto, replay, overflow, daily cap and score sources. No live concurrency test.');
 }catch(e){console.error('FAIL',e.code,e.message,e.where??'',e.position??'',e.internalPosition??'',e.internalQuery??'');process.exitCode=1}finally{await db.close()}
