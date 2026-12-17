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
 await pg.query("insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state,settled_at) values($1,$2,$3,'FRIEND:ASSIST','SETTLED',now()),($4,$5,$3,'FRIEND:ASSIST','SETTLED',now())",[left,actor,id,right,target]);
 await pg.query("insert into public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start) values($1,$2,$3,$4,$5,$6,'ASSIST',$7)",[left,right,actor,target,parent,id,day]);
 await pg.query("insert into public.farm_v2_mutation(request_id,user_id,action,transaction_state,response) values ($1,$2,$3,'COMPLETED',$4)",[id,actor,"FRIEND:ASSIST:"+target+":AUTO",JSON.stringify({oneClick:true,successful:true,landIds:[1],interactionState:{private:"not-in-output"}})]);
 await pg.exec(await source('./farm-committed-end-writer.review.sql'));
 const one=async(q,a=[])=>(await pg.query(q,a)).rows[0].out;
 const receiptHash=sha(JSON.stringify([true,true,[1]]));
 const sql="select farm_v2_friend_candidate_journal_v1.mark_committed_child($1,$2,$3,$4,$5,$6,$7) as out";
 const args=[sha(secret),target,day,left,right,receiptHash,Date.now()+10000];
 const count=()=>one("select count(*)::int as out from public.farm_v2_authorization_attempt where core_settled_at is not null");
 assert.equal(await one(sql,args),false,"owner cannot invoke verifier path");
 await pg.exec("alter role farm_v2_qa_friend_runtime login; alter role farm_v2_qa_friend_verifier login; set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'ASSIST',$5) as out",[sha(secret),marker,actor,parent,expiry]),true);
 await assert.rejects(pg.exec("select * from public.farm_v2_authorization_attempt"),/permission denied/);
 for (const [i,bad] of [[0,sha("wrong")],[1,other],[2,day+86400000],[3,right],[4,left],[5,"0".repeat(64)],[6,Date.now()-1]]) {
  const wrong=[...args];wrong[i]=bad;assert.equal(await one(sql,wrong),false,"reject wrong field "+i);
 }
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 await assert.rejects(one(sql,args),/permission denied/);
 await pg.exec("set session authorization postgres");
 assert.equal(await count(),0);
 await pg.query("update public.farm_v2_authorization_attempt set core_settled_at=now() where id=$1",[left]);
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one(sql,args),false,"partial acknowledgement is not silently repaired");
 await pg.exec("set session authorization postgres");
 assert.equal(await count(),1);
 await pg.exec("update public.farm_v2_authorization_attempt set core_settled_at=null");
 await pg.exec("set session authorization farm_v2_qa_friend_verifier; begin");
 assert.equal(await one(sql,args),true);
 await pg.exec("rollback; set session authorization postgres");
 assert.equal(await count(),0,"rollback clears both markers");
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one(sql,args),true);
 await pg.exec("set session authorization postgres");
 const state=()=>one("select jsonb_agg(core_settled_at order by id) as out from public.farm_v2_authorization_attempt");
 const done=await state();
 assert.equal(await count(),2);assert.equal(done[0],done[1]);
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one(sql,args),true);
 await pg.exec("set session authorization postgres");
 assert.deepEqual(await state(),done,"replay is read-only");
 console.log("FARM_COMMITTED_END_ATOMIC_PASS");
}finally{await pg.close()}
