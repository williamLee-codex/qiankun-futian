import assert from "node:assert/strict";
import fs from "node:fs";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const sql=fs.readFileSync(new URL("../../docs/sql/candidates/farm-friend-held-receipt-fence.candidate.sql",import.meta.url),"utf8");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const day=Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
const child="farm-assist-all:"+day+":"+id(6);
const settle=()=>db.query("update public.farm_v2_mutation set transaction_state='COMPLETED',response=$2 where request_id=$1",[child,{oneClick:true,successful:true,landIds:[2]}]);
async function tryCommit(){
  await db.exec("begin; update balance set n=n+10");
  try {await settle(); await db.exec("commit");} catch(error){await db.exec("rollback");throw error;}
}
try {
 await db.exec(`
  create table public.farm_v2_mutation(user_id text,request_id text,action text,transaction_state text,response jsonb);
  create table public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text,settled_at timestamptz,core_settled_at timestamptz);
  create table balance(n int); insert into balance values(0);
 `);
 await assert.rejects(db.exec(sql),/REVIEW_REQUIRED/);
 await db.exec("rollback; set farm_v2.friend_asset_fence_install='reviewed-candidate'");
 await db.exec(sql);
 await db.query("insert into public.farm_v2_mutation values($1,$2,$3,'PENDING',null)",[id(1),child,`FRIEND:ASSIST:${id(2)}:AUTO`]);
 await db.exec("insert into public.farm_v2_mutation values('ordinary','ordinary-friend','FRIEND:ASSIST','COMPLETED','{}')");
 await assert.rejects(tryCommit(),/RECEIPT_REFUSED/);
 await db.exec("update farm_v2_friend_batch_release.activation set enabled=true");
 await assert.rejects(tryCommit(),/RECEIPT_REFUSED/);
 const ms=Date.now();
 await db.query("insert into farm_v2_friend_batch_release.verified_holds values($1,$2,$3,$4,'ASSIST',$5,$6,$7,$8,$9,$10)",[id(1),id(2),id(3),child,day,id(4),id(5),"a".repeat(64),ms-100,ms+50000]);
 await assert.rejects(tryCommit(),/RECEIPT_REFUSED/);
 await db.query("insert into public.farm_v2_authorization_attempt values($1,$2,$5,'FRIEND:ASSIST','OPEN',null,null),($3,$4,$5,'FRIEND:ASSIST','OPEN',null,null)",[id(4),id(1),id(5),id(2),child]);
 await db.query("update farm_v2_friend_batch_release.verified_holds set verified_at_ms=$1,expires_at_ms=$2",[ms-10000,ms-5000]);
 await assert.rejects(tryCommit(),/RECEIPT_REFUSED/);
 assert.equal((await db.query("select n from balance")).rows[0].n,0);
 await db.query("update farm_v2_friend_batch_release.verified_holds set expires_at_ms=$1",[ms+50000]);
 await db.exec("delete from farm_v2_friend_batch_release.verified_holds");
 const args=[id(1),id(2),id(3),child,"ASSIST",day,id(4),id(5),"a".repeat(64),Date.now(),Date.now()+10000];
 const ingress="select farm_v2_friend_batch_release.record_verified_hold($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ok";
 assert.equal((await db.query(ingress,args)).rows[0].ok,true);
 assert.equal((await db.query(ingress,args)).rows[0].ok,true);
 const conflict=[...args]; conflict[8]="b".repeat(64); assert.equal((await db.query(ingress,conflict)).rows[0].ok,false);
 await tryCommit();
 assert.equal((await db.query("select n from balance")).rows[0].n,10);
 console.log("FARM_NATIVE_RECEIPT_FENCE_PASS: legacy unaffected, closed/missing/expired/unpaired receipt rolls back assets, exact held pair commits");
} finally {await db.close();}
