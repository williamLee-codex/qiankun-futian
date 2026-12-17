import {makeScopedCandidateHeldVerifier,heldPublicKeyFingerprint} from "../../artifacts/api-server/src/lib/farm-v2-friend-held-ingress.mjs";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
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
 const now=Date.now(), expiry=now+48_000, secret="A".repeat(43);
 const day=Number((await pg.query("select public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp()) as d")).rows[0].d);
 const hex=sha(JSON.stringify(["farm.v2.assist.all.v1",actor,parent,target]));
 const child=hex.slice(0,8)+"-"+hex.slice(8,12)+"-4"+hex.slice(13,16)+"-8"+hex.slice(17,20)+"-"+hex.slice(20,32);
 const id="farm-assist-all:"+day+":"+child;
 await pg.query("insert into public.farm_v2_friend_batch_candidate_scope_v1 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
 marker,"prj_yHLoOaazys2QKouxgRwWox4czYRy","env_ipzMyDtOnvju28ePF9cVmgfgchoZ","prj_0hL06cdlv0cUn60xaEjjWDinuEw0","env_0ynBqxdAfE95jcjJxxEDaJBQaEn7",
 "farm-receipt-qa.vercel.app","core-receipt-qa.vercel.app","dpl_0123456789abcdefghijklmnopq","dpl_abcdefghijklmnopqrstuvwxyzZ","a".repeat(40),"b".repeat(40),expiry]);
 await pg.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values ($1,$2,$3,true)",[marker,actor,target]);

 await pg.exec(await source("./farm-register-child.review.sql"));
 await pg.exec(await source("./farm-verified-hold-ingress.review.sql"));
 const sql="select farm_v2_friend_candidate_journal_v1.register_child($1,$2::uuid,$3::bigint,$4::uuid,$5::uuid) as out";
 const one=async(q,a=[])=>(await pg.query(q,a)).rows[0].out;
 const args=[secret,target,day,left,right];
 const count=()=>one("select count(*)::int as out from public.farm_v2_authorization_attempt where request_id=$1",[id]);
 await pg.exec("alter role farm_v2_qa_friend_runtime login; alter role farm_v2_qa_friend_verifier login; set session authorization farm_v2_qa_friend_verifier");
 assert.equal(await one("select farm_v2_friend_candidate_journal_v1.issue_bound_capability(decode($1,'hex'),$2,$3,$4,'ASSIST',$5) as out",[sha(secret),marker,actor,parent,expiry]),true);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 assert.equal(await one(sql,args),true);
 const keys=generateKeyPairSync("ed25519"); const pin=heldPublicKeyFingerprint(keys.publicKey);
 await pg.exec("set session authorization postgres");
 await pg.query("insert into public.farm_v2_friend_batch_candidate_verifier_v1 values ($1,$2)",[marker,pin]);
 const nowBind=Date.now();
 const body={actorId:actor,audience:"dpl_0123456789abcdefghijklmnopq",coreDeployment:"dpl_abcdefghijklmnopqrstuvwxyzZ",
  dayStart:day,farmDeployment:"dpl_0123456789abcdefghijklmnopq",issuedAtMs:nowBind,issuerOrigin:"https://core-receipt-qa.vercel.app",
  keyId:pin,kind:"ASSIST",marker,operationId:left,parentId:parent,requestId:id,required:30,targetId:target,
  targetOperationId:right,validUntilMs:expiry};
 const nonce="C".repeat(43), expected={actorId:actor,targetId:target,kind:"ASSIST",parentId:parent,requestId:id,dayStart:day,operationId:left,targetOperationId:right,nonce};
 const raw={...body,version:1,appId:"qiankun-futian",scope:"farm.friend.batch.held.v1",nonce,effectivePaidCrystals:0,targetPaidCrystals:0};
 const ordered=JSON.stringify(Object.fromEntries(Object.entries(raw).sort(([a],[b])=>a<b?-1:a>b?1:0)));
 const blob=Buffer.from(ordered).toString("base64url"), pre="phg1."+blob;
 const proof=pre+"."+sign(null,Buffer.from(pre),keys.privateKey).toString("base64url");
 const signedDigest=sha(proof);
 const reply={operationId:left,targetOperationId:right,effectivePaidCrystals:0,targetPaidCrystals:0,
  membership:{held:true,parentId:parent,kind:"ASSIST",dayStart:day,required:30},signedHold:proof};
 let calls=0;
 const hosted=makeScopedCandidateHeldVerifier({pins:{marker,issuerOrigin:body.issuerOrigin,coreDeployment:body.coreDeployment,
  farmDeployment:body.farmDeployment,keyId:pin,environmentSlug:"fixed664-qa"},key:keys.publicKey,cap:{opaque:secret,expiresAt:expiry},
  checkScope:async()=>true,attestedVerifierQuery:async(sql,args)=>{calls++;assert.equal(args[0],sha(secret));return pg.query(sql,args);}});
 const ingest="select farm_v2_friend_candidate_journal_v1.bind_candidate_hold($1,$2::jsonb,$3) as out";
 const apply=(p=body,d=sha(secret))=>one(ingest,[d,JSON.stringify(p),signedDigest]);
 assert.equal(await apply(),null);
 await pg.exec("set session authorization farm_v2_qa_friend_runtime");
 await assert.rejects(apply(),/permission denied/);
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 await assert.rejects(one("select public.farm_v2_friend_batch_bind_verified_hold_candidate_v1($1,$2,$3,$4) as out",[JSON.stringify(body),signedDigest,"a".repeat(40),"b".repeat(40)]),/permission denied/);
 for(const [k,bad] of [["actorId",other],["issuerOrigin","https://wrong-test.vercel.app"],["targetOperationId",left],["required",50]]){
   assert.equal(await apply({...body,[k]:bad}),null);
 }
 assert.equal(await apply(body,"0".repeat(64)),null);
 assert.equal(await hosted({...expected,nonce:"d".repeat(43)},reply),null);
 assert.equal(calls,0);
 await pg.exec("begin");
 assert.deepEqual(await apply(),{digest:signedDigest,operationId:left,validUntilMs:expiry});
 await pg.exec("rollback; set session authorization postgres");
 assert.equal(await one("select count(*)::int as out from public.farm_v2_friend_batch_candidate_hold_v1"),0);
 await pg.exec("set session authorization farm_v2_qa_friend_verifier");
 assert.deepEqual(await apply(),{digest:signedDigest,operationId:left,validUntilMs:expiry});
 assert.equal(await hosted(expected,reply),expiry);
 assert.equal(calls,1);
 await pg.exec("set session authorization postgres");
 assert.equal(await one("select count(*)::int as out from public.farm_v2_friend_batch_candidate_hold_v1"),1);
 console.log("FARM_SCOPED_VERIFIED_HOLD_PASS");
}finally{await pg.close()}
