import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {readFile} from "node:fs/promises";
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);
const pg=new PGlite();
const source=p=>readFile(new URL(p,import.meta.url),"utf8");
const sha=s=>createHash("sha256").update(s).digest("hex");
try{
 const schema=await source("../farm-friend-acceptance-db/schema-owner-only.sql");
 await pg.exec(schema.split("EXECUTE $ddl$")[1].split("$ddl$;")[0]);
 await pg.exec("create or replace function public.farm_v2_friend_batch_candidate_native_target_v1() returns boolean language sql stable as 'select true'");
 const journal=await source("../farm-friend-hosted-readiness/candidate-journal.review.sql");
 await pg.exec(journal.replace(/DO \$boundary\$[\s\S]*?END \$boundary\$;/,""));
 await pg.exec("create or replace function farm_v2_friend_candidate_journal_v1.target_is_owner_fixture() returns boolean language sql stable as 'select current_user = ''postgres'''");
 await pg.exec("create role farm_v2_qa_friend_runtime nologin noinherit; create role farm_v2_qa_friend_verifier nologin noinherit");
 await pg.exec(await source("./farm-journal-issuer.review.sql"));
 await pg.exec(await source("./farm-journal-issuer-deadline.review.sql"));
 await pg.exec(await source("./farm-child-receipt-gateway.review.sql"));
 const marker="55777777-aaaa-4aaa-8777-222222222222", actor="55111111-aaaa-4aaa-8111-111111111111",
 parent="55444444-aaaa-4aaa-8444-222222222222", target="55222222-aaaa-4aaa-8222-111111111111", other="55333333-aaaa-4aaa-8333-111111111111";
 const left="55777777-aaaa-4aaa-8777-111111111111", right="55888888-aaaa-4aaa-8888-111111111111";
 const now=Date.now(), expiry=now+30_000, secret="A".repeat(43);
 const day=Number((await pg.query("select public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp()) as d")).rows[0].d);
 const hex=sha(JSON.stringify(["farm.v2.assist.all.v1",actor,parent,target]));
 const child=hex.slice(0,8)+"-"+hex.slice(8,12)+"-4"+hex.slice(13,16)+"-8"+hex.slice(17,20)+"-"+hex.slice(20,32);
 const id="farm-assist-all:"+day+":"+child;
 await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
 marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",
 "farm-receipt-qa.vercel.app","core-receipt-qa.vercel.app","dpl_0123456789abcdefghijklmnopq","dpl_abcdefghijklmnopqrstuvwxyzZ","a".repeat(40),"b".repeat(40),expiry]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values ($1,$2,$3,true)",[marker,actor,target]);

 await pg.exec(await source("./farm-register-child.review.sql"));
 const sql="select farm_v2_friend_candidate_journal_v1.register_child($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid) as out";
 const one=async(q,a=[])=>(await pg.query(q,a)).rows[0].out;
 const args=[secret,target,day,left,right];
 const count=()=>one("select count(*)::int as out from public.farm_v2_authorization_attempt where request_id=$1",[id]);
 await pg.exec("alter role farm_v2_qa_friend_runtime login; alter role farm_v2_qa_friend_verifier login; set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'ASSIST',$5) as out",[sha(secret),marker,actor,parent,expiry]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 await assert.rejects(pg.exec("select * from public.farm_v2_authorization_attempt"),/permission denied/);
 assert.equal(await one(sql,[secret,other,day,left,right]),false);
 assert.equal(await one(sql,[secret,target,day-86400000,left,right]),false);
 assert.equal(await one(sql,["B".repeat(43),target,day,left,right]),false);
 assert.equal(await one(sql,[secret,target,day,left,left]),false);
 await pg.exec("begin");
 assert.equal(await one(sql,args),true);
 await pg.exec("rollback; set session authorization postgres");
 assert.equal(await count(),0);
 assert.equal(await one("select count(*)::int as out from public.farm_v2_friend_batch_pair_v1"),0);
 await pg.query("insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,'other','FRIEND:ASSIST','OPEN')",[right,other]);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 await assert.rejects(one(sql,args),(error)=>error.code==="23505");
 await pg.exec("set session authorization postgres");
 assert.equal(await count(),0,"conflicting second permit must not leave the first");
 await pg.query("delete from public.farm_v2_authorization_attempt where id=$1 and request_id='other'",[right]);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 assert.equal(await one(sql,args),true);
 assert.equal(await one(sql,args),false);
 await pg.exec("set session authorization postgres");
 assert.equal(await count(),2);
 assert.equal(await one("select count(*)::int as out from public.farm_v2_friend_batch_pair_v1 where actor_id=$1 and target_id=$2 and request_id=$3",[actor,target,id]),1);
 console.log("FARM_RESTRICTED_CHILD_REGISTRATION_PASS");
}finally{await pg.close()}
