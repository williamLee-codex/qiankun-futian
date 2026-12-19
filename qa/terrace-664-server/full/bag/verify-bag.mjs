
import fs from 'node:fs';import assert from 'node:assert/strict';
import {PGlite} from '../.terrace-break-839/embedded/package/dist/index.js';
const read=(s)=>fs.readFileSync(new URL(s,import.meta.url),'utf8').replace(/\r\n/g,'\n').replace(/^\\set[^\n]*\n?/gm,'');
const base='../.terrace-break-839/', source=base+'original/handoff/', terrace='release-preflight/source/artifacts/api-server/docs/sql/terrace/';
const net=(s)=>s.replaceAll("inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet","inet_server_addr() IS NOT NULL").replaceAll("inet_server_addr()='127.0.0.1'::inet","inet_server_addr() IS NULL");
const db=new PGlite();
const apply=async(p,content)=>{try{await db.exec(net(content??read(p)));}catch(e){throw new Error(p+': '+e.message,{cause:e})}};
try{
 await db.waitReady;
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE terrace_tap_worker_qa NOLOGIN; SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'");
 for(const p of [terrace+'terrace-progression.sql',terrace+'terrace-treasure-display.sql',terrace+'terrace-auto-hits.sql','tian-gong-law-20261214/terrace-law.sql',
 terrace+'terrace-fruit-shop.sql',terrace+'terrace-events.sql',terrace+'terrace-hud.sql','final-four-rank-20261214/terrace-ranking.sql','tian-gong-law-20261214/terrace-law-endpoints.sql',
 'release-preflight/source/lib/db/migrations/0002_farm_v2_game_baseline.sql']) await apply(source+p);
 const inv=source+'release-preflight/source/artifacts/api-server/docs/sql/farm-v2-signin-consumables.sql';
 await apply(inv,read(inv).split(/^create or replace function/im)[0]);
 for(const p of [terrace+'terrace-periodic-shop.sql','tian-gong-talismans-shop-20261214/install.sql','tian-gong-talismans-native-bag-20261214/install-native.sql',
 'tian-gong-talismans-mark-20261214/install-combined.sql','tian-gong-talismans-final-hits-20261214/install.sql',
 'tian-gong-talismans-fruit-approved-20261214/install-fruit.sql','tian-gong-talismans-events-approved-20261214/install-combined.sql',
 'tian-gong-talismans-fruit-mixed-approved-20261214/install-mixed.sql','tian-gong-talismans-event-final-20261214/expire-schema.sql',
 'tian-gong-talismans-final-integrated-20261214/member-expire.sql','tian-gong-talismans-final-integrated-20261214/dispatch.sql'])await apply(source+p);
 await apply(base+'break-native.sql');
 const chest=read('../.terrace-atomic-848/chest-source.sql');
 const joint=chest.replace("current_database()<>'terrace_chest_qa'","(current_database()<>'postgres' OR NOT terrace_spirit_qa.isolated())");
 assert.notEqual(joint,chest);await apply('chest-source',joint);
 await apply('../.terrace-atomic-848/atomic.sql');

 const proof=read('./bag.test.sql');
 await assert.rejects(db.exec(proof),/TERRACE_BAG_MISSING/);await db.exec('rollback');
 console.log('RED expected: native opening adapter missing');
 if(!process.argv.includes('--red-only')){
  const sql=read('./bag.sql');
  await assert.rejects(db.exec(sql),/TERRACE_BAG_QA_ONLY/);await db.exec('rollback');
  await apply('./bag.sql',sql);await db.exec(proof);
  console.log('GREEN: existing fruit balance, consumables and material warehouse; FIFO grant, consumable debit, overflow rollback and exact replay. No live multi-session or public API.');
 }
}catch(e){console.error('FAIL',e.message,e.cause?.where??e.where??'',e.cause?.code??e.code??'');process.exitCode=1}finally{await db.close()}
