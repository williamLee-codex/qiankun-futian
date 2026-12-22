import assert from "node:assert/strict";
import fs from "node:fs";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const sha="a".repeat(64);
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const day=Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
const req="farm-borrow-all:"+day+":"+id(4);
const args=[id(1),id(2),id(3),req,"BORROW",day];
const query=async(sql,values)=>(await db.query(sql,values)).rows[0]?.x;
try {
 await db.exec("create table public.farm_v2_mutation(user_id text,request_id text,action text,transaction_state text,response jsonb); create table public.farm_v2_authorization_attempt(id uuid primary key,user_id text,request_id text,action text,state text,settled_at timestamptz,core_settled_at timestamptz); set farm_v2.friend_asset_fence_install='reviewed-candidate';set farm_v2.friend_batch_runtime_install='reviewed-candidate'");
 for(const file of ["farm-friend-held-receipt-fence.candidate.sql","farm-friend-production-runtime.candidate.sql"])
   await db.exec(fs.readFileSync(new URL("../../docs/sql/candidates/"+file,import.meta.url),"utf8"));
 const pair=(args,create)=>query("select farm_v2_friend_batch_release.pair($1,$2,$3,$4,$5,$6,$7) x",[...args,create]);
 const journal=(verb,obj)=>query("select farm_v2_friend_batch_release.journal($1,$2,$3,$4,$5) x",[args[0],args[2],args[4],verb,obj]);
 await assert.rejects(pair(args,true),/BATCH_DISABLED/);
 await db.exec("update farm_v2_friend_batch_release.activation set enabled=true");
 await assert.rejects(pair(args,true),/INVALID_CHILD/);
 assert.ok((await journal("open",{actorId:id(1),requestId:id(3),dayStart:day,targets:[{targetId:id(2),requestId:id(4)}]}))?.plan);
 await assert.rejects(pair([id(1),id(8),id(3),req,"BORROW",day],true),/INVALID_CHILD/);
 const first=await pair(args,true); assert.equal(first.created,true);
 const replay=await pair(args,true); assert.equal(replay.created,false); assert.equal(replay.operationId,first.operationId);
 const gate=digest=>query("select farm_v2_friend_batch_release.native_hold($1,$2,$3,$4,$5,$6,$7,$8) x",
    [first.operationId,first.targetOperationId,args[0],args[1],req,"BORROW",day,digest]);
 assert.equal(await gate(sha),false);
 const now=Date.now();
 assert.equal(await query("select farm_v2_friend_batch_release.record_verified_hold($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) x",
   [...args,first.operationId,first.targetOperationId,sha,now,now+10000]),true);
 assert.equal(await gate("b".repeat(64)),false);
 assert.equal(await gate(sha),true);
 console.log("FARM_RUNTIME_SQL_PASS: disabled, actual BORROW plan, wrong recipient denied, immutable pair reused, installed exact cryptographic digest gate");
} finally { await db.close(); }
