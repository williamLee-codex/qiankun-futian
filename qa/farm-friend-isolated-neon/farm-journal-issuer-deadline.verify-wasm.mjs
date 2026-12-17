import {pathToFileURL} from "node:url";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const pg=new PGlite();
const source=p=>readFile(new URL(p,import.meta.url),"utf8");
try {
  const schema=await source("../farm-friend-acceptance-db/schema-owner-only.sql");
  await pg.exec(schema.split("EXECUTE $ddl$")[1].split("$ddl$;")[0]);
  // Only platform attestation is simulated; role checks, ABI, capability and
  // expiry enforcement execute natively on a fresh in-memory PostgreSQL.
  await pg.exec("create or replace function public.farm_v2_friend_batch_candidate_native_target_v1() returns boolean language sql stable as 'select true'");
  const journal=await source("../farm-friend-hosted-readiness/candidate-journal.review.sql");
  await pg.exec(journal.replace(/DO \$boundary\$[\s\S]*?END \$boundary\$;/,""));
  await pg.exec("create or replace function farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() returns boolean language sql stable as 'select current_user = ''postgres'''");
  await pg.exec("create role farm_v2_qa_friend_verifier nologin noinherit; create role farm_v2_qa_friend_runtime nologin noinherit");
  await pg.exec(await source("./farm-journal-issuer.review.sql"));
  await pg.exec(await source("./farm-journal-issuer-deadline.review.sql"));
  const marker="55777777-aaaa-4aaa-8777-222222222222", actor="55111111-aaaa-4aaa-8111-111111111111",
    request="55444444-aaaa-4aaa-8444-222222222222", target="55222222-aaaa-4aaa-8222-111111111111";
  const now=Date.now(), bound=now+25_000, scope=now+55_000;
  await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
    marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",
    "farm-journal-deadline-qa.vercel.app","core-journal-deadline-qa.vercel.app",
    "dpl_0123456789abcdefghijklmnopq","dpl_abcdefghijklmnopqrstuvwxyzZ","a".repeat(40),"b".repeat(40),scope]);
  await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values($1,$2,$3,true)",[marker,actor,target]);
  const f="farm_v2_friend_candidate_journal_v1.issue_bound_capability";
  const args=[Buffer.alloc(32,7),marker,actor,request,"ASSIST"];
  const issue=async(deadline,fields=args)=>(await pg.query("select "+f+"($1::bytea,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bigint) as issued",[...fields,deadline])).rows[0].issued;
  assert.equal(await issue(bound),false,"owner must not mint");
  await pg.exec("alter role farm_v2_qa_friend_verifier login; alter role farm_v2_qa_friend_runtime login");
  await pg.exec("set session authorization farm_v2_qa_friend_runtime");
  await assert.rejects(issue(bound),/permission denied/);
  await pg.exec("reset session authorization; set session authorization farm_v2_qa_friend_verifier");
  await assert.rejects(pg.query("select "+f+"($1::bytea,$2::uuid,$3::uuid,$4::uuid,$5::text)",args),/permission denied/);
  assert.equal(await issue(now-1),false);
  assert.equal(await issue(scope+1),false);
  assert.equal(await issue(null),false);
  assert.equal(await issue(bound,[...args.slice(0,2),target,...args.slice(3)]),false);
  await pg.exec("begin");
  assert.equal(await issue(bound),true);
  await pg.exec("rollback");
  assert.equal(await issue(bound),true);
  assert.equal(await issue(bound),false,"exact digest cannot be duplicated");
  await pg.exec("set session authorization postgres");
  const stored=(await pg.query("select expires_at_ms from farm_v2_friend_candidate_journal_v1.capabilities")).rows;
  assert.deepEqual(stored.map(r=>Number(r.expires_at_ms)),[bound]);
  console.log("ISSUER_DEADLINE_NATIVE_PASS owner_denied=1 runtime_denied=1 old_abi_denied=1 expiry_guard=3 wrong_actor=1 exact_expiry=1 rollback=1 duplicate=1");
} finally { await pg.close(); }
