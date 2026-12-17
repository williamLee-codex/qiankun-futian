import {strict as assert} from "node:assert";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const pg=new PGlite(),source=p=>readFile(new URL(p,import.meta.url),"utf8");
try{
 const fixture=await source("../farm-friend-acceptance-db/schema-owner-only.sql");
 await pg.exec(fixture.split("EXECUTE $ddl$")[1].split("$ddl$;")[0]);
 const j=await source("../farm-friend-hosted-readiness/candidate-journal.review.sql");
 await pg.exec(j.replace(/DO \$boundary\$[\s\S]*?END \$boundary\$;/,""));
 await pg.exec("create or replace function farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() returns boolean language sql as 'select current_user = ''postgres''';create role farm_v2_qa_friend_runtime login noinherit; grant usage on schema farm_v2_friend_candidate_journal_v1 to farm_v2_qa_friend_runtime");
 const d=await source("./farm-candidate-scope-reader.review.sql");
 await pg.exec(d.split("EXECUTE $ddl$")[1].split("$ddl$;")[0]);
 const marker="55111111-aaaa-4aaa-8111-111111111111", actor="55222222-aaaa-4aaa-8222-111111111111", peer="55333333-aaaa-4aaa-8333-111111111111";
 const farm="dpl_0123456789abcdefghijklmnopq",core="dpl_abcdefghijklmnopqrstuvwxyzZ",host="farm-scope-fixture.vercel.app",src="a".repeat(40);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",
  [marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",host,"core-scope-fixture.vercel.app",farm,core,src,"b".repeat(40),Date.now()+90000]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values($1,$2,$3,true)",[marker,actor,peer]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_verifier_v1 values($1,$2)",[marker,"c".repeat(64)]);
 const q=async(a=[host,farm,src])=>(await pg.query("select farm_v2_friend_candidate_journal_v1.read_candidate_scope($1,$2,$3) as out",a)).rows[0].out;
 assert.equal(await q(),null);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 const real=await q();assert.equal(real.marker,marker);assert.deepEqual(real.qaActors,[actor,peer]);assert.equal(real.keyId,"c".repeat(64));
 assert.equal(await q([host,farm,"d".repeat(40)]),null);
 assert.equal(await q(["wrong.vercel.app",farm,src]),null);
 await assert.rejects(pg.exec("select * from public.farm_v2_friend_batch_candidate_scope_v1"),/permission denied/);
 console.log("FARM_EXACT_HOSTED_SCOPE_READER_PASS");
}finally{await pg.close();}
