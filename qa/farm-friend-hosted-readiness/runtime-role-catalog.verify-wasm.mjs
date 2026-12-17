import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {pathToFileURL} from "node:url";
import { exactFarmFriendRuntimeCatalog as hostedSql } from "../../artifacts/api-server/src/lib/farm-v2-friend-runtime-catalog.mjs";
const { PGlite }=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const source=p=>readFile(new URL(p,import.meta.url),"utf8");
const pg=new PGlite();
try{
 const schema=await source("../farm-friend-acceptance-db/schema-owner-only.sql");
 const bootstrap=await source("../farm-friend-isolated-neon/farm-owner-bootstrap.sql");
 const tables=bootstrap.slice(bootstrap.indexOf("CREATE TABLE public.farm_v2_player_state"),bootstrap.indexOf("CREATE TABLE public.farm_v2_mutation"));
 await pg.exec(schema.split("EXECUTE $ddl$")[1].split("$ddl$;")[0]);
 await pg.exec(tables);
 // Emulate the two hosted attestations and the fixture engine version only for disposable Postgres. All
 // function, table, column, identity, and role checks below are the real SQL.
 await pg.exec("create or replace function public.farm_v2_friend_batch_candidate_native_target_v1() returns boolean language sql stable as 'select true'");
 const journal=await source("./candidate-journal.review.sql");
 await pg.exec(journal.replace(/DO \$boundary\$[\s\S]*?END \$boundary\$;/,""));
 await pg.exec("create role neondb_owner nologin noinherit; create role farm_v2_qa_friend_runtime nologin noinherit; create role farm_v2_qa_friend_verifier nologin noinherit");
 for(const f of ["farm-journal-issuer","farm-journal-issuer-deadline","farm-child-receipt-gateway","farm-committed-end-writer","farm-register-child","farm-asset-transaction","farm-verified-hold-ingress"]){
   await pg.exec(await source("../farm-friend-isolated-neon/"+f+".review.sql"));
 }
 const localSql=hostedSql.replace("pg_catalog.current_database()='farm_friend_trade_qa'","true")
   .replace("pg_catalog.current_setting('server_version_num')::int/10000=18","true")
   .replace(/\(select count\(\*\) from pg_catalog\.pg_settings[\s\S]*?\)=2/,"true");
 const isReady=(sql=localSql)=>pg.query(sql).then(q=>q.rows[0].runtime_ready);
 const owner=()=>pg.exec("set session authorization postgres");
 const runtime=()=>pg.exec("set session authorization farm_v2_qa_friend_runtime");
 assert.equal(await isReady(),false,"owner connection is never the candidate");
 await runtime();
 assert.equal(await isReady(),false,"NOLOGIN is not ready even under test SET SESSION AUTHORIZATION");
 await owner();
 await pg.exec("alter role farm_v2_qa_friend_runtime login");
 await runtime();
 assert.equal(await isReady(hostedSql),false,"the exact production-like query rejects local Postgres");
 assert.equal(await isReady(),true,"only exact narrow procedures are needed");
 await owner();
 await pg.exec("grant select(planted_quantity) on public.farm_v2_land to farm_v2_qa_friend_runtime");
 await runtime();
 assert.equal(await isReady(),false,"even a single direct asset column is blocked");
 await owner();
 await pg.exec("revoke select(planted_quantity) on public.farm_v2_land from farm_v2_qa_friend_runtime");
 await pg.exec("revoke execute on function farm_v2_friend_candidate_journal_v1.asset_tx(text,uuid,bigint,uuid,uuid,jsonb) from farm_v2_qa_friend_runtime");
 await runtime();
 assert.equal(await isReady(),false,"missing writer is not ready");
 await owner();
 await pg.exec("grant execute on function farm_v2_friend_candidate_journal_v1.asset_tx(text,uuid,bigint,uuid,uuid,jsonb) to farm_v2_qa_friend_runtime");
 await pg.exec("grant execute on function farm_v2_friend_candidate_journal_v1.mark_committed_child(text,uuid,bigint,uuid,uuid,text,bigint) to farm_v2_qa_friend_runtime");
 await runtime();
 assert.equal(await isReady(),false,"issuer/ACK-verifier cannot be used as the transaction login");
 console.log("SCOPED_FARM_RUNTIME_CATALOG_PASS");
} finally {await pg.close();}
