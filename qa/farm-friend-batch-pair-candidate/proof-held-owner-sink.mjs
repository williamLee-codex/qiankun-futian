import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash,generateKeyPairSync,randomBytes,randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
import {makeCandidatePrivateHeldOwnerVerifier} from "./held-owner-sink.mjs";
assert(process.env.CANDIDATE_HELD_FIXTURE==="pglite-disposable"&&process.env.CANDIDATE_PGLITE_MODULE&&process.env.CANDIDATE_HELD_TRANSCRIPT_MODULE);
const {PGlite}=await import(pathToFileURL(process.env.CANDIDATE_PGLITE_MODULE).href);
const {makeVerifyAndBindHeldGrant,makeHeldTranscriptIssuer,heldPublicKeyFingerprint}=await import(pathToFileURL(process.env.CANDIDATE_HELD_TRANSCRIPT_MODULE).href);
const file=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const db=new PGlite();
const hash=x=>createHash("sha256").update(x).digest("hex");
let entered=0,loseAck=false;
const ownerPool={connect:async()=>{
 entered++;return {release(){},async query(sql,args){
  if(["BEGIN","COMMIT","ROLLBACK"].includes(sql)){
   await db.exec(sql);
   if(sql==="COMMIT"&&loseAck){loseAck=false;throw Error("synthetic lost acknowledgement");}
   return {command:sql};
  }
  assert.equal(args.length,4);
  const projected=JSON.parse(args[0]);
  for(const secret of ["signedHold","effectivePaidCrystals","targetPaidCrystals","nonce"])assert(!Object.hasOwn(projected,secret));
  try{return await db.query(sql,args);}catch(e){console.error("synthetic sink SQL:",e.message,e.where);throw e;}
 }};
}};
try{
 await db.exec("create role anon;create role authenticated;create role farm_v2_runtime;");
 for(const p of [
 "../../lib/db/migrations/0001_farm_v2_authority_reconciliation.sql",
 "../../lib/db/migrations/0002_farm_v2_game_baseline.sql",
 "../farm-friend-core-fence-stage/farm-batch-pair-discovery.review.sql",
 "../../deploy/farm-v2-api/migrations/farm-friend-batch-pair-candidate-v1-up.sql",
 "../../deploy/farm-v2-api/migrations/farm-friend-batch-held-owner-sink-v1-up.sql",
 ]) await db.exec(file(p));
 const actorId=randomUUID(),targetId=randomUUID(),marker=randomUUID(),parentId=randomUUID();
 const operationId=randomUUID(),targetOperationId=randomUUID();
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const keyId=heldPublicKeyFingerprint(publicKey);
 const farmDeployment="dpl_farmFixture",coreDeployment="dpl_coreFixture",issuerOrigin="https://core-pair-fixture.vercel.app";
 const farmSource="a".repeat(40),coreSource="b".repeat(40);
 const now=Date.now;
 const pins={marker,farmDeployment,coreDeployment,issuerOrigin,keyId,environmentSlug:"fixed664-qa"};
 const dayStart=Math.floor((now()+10800000)/86400000)*86400000-10800000;
 const kind="ASSIST",required=30,nonce=randomBytes(32).toString("base64url");
 const h=hash(JSON.stringify(["farm.v2.assist.all.v1",actorId,parentId,targetId]));
 const childId=[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
 const requestId=`farm-assist-all:${dayStart}:${childId}`;
 const expected={actorId,targetId,parentId,operationId,targetOperationId,requestId,dayStart,kind,nonce};
 const nativeReceipt={operationId,targetOperationId,effectivePaidCrystals:1,targetPaidCrystals:2,
  membership:{held:true,parentId,dayStart,kind,required}};
 const issuedAtMs=now()-1,validUntilMs=issuedAtMs+60000;
 let currentNonce=nonce;
 const issuer=makeHeldTranscriptIssuer({pins,getSigningKey:async()=>privateKey,readOrIssueDurable:async()=>{
  return {version:1,appId:"qiankun-futian",scope:"farm.friend.batch.held.v1",...expected,...{nonce:currentNonce,required,issuedAtMs,validUntilMs},
   marker,keyId,audience:farmDeployment,farmDeployment,coreDeployment,issuerOrigin,effectivePaidCrystals:1,targetPaidCrystals:2};
 }});
 const signed=await issuer(expected,nativeReceipt);
 const verified=makeCandidatePrivateHeldOwnerVerifier({makeVerifyAndBindHeldGrant,pins,publicKey,ownerPool,farmSource,coreSource,now});
 assert.equal(await verified(expected,{...signed,signedHold:signed.signedHold.replace(/.$/,c=>c==="A"?"Q":"A")}),null);
 assert.equal(entered,0,"Ed25519 verifies before owner SQL");
 await db.query(`insert into public.farm_v2_friend_batch_candidate_scope_v1 values($1,
 'prj_yHLoOaazys2QKouxgRwWox4czYRy','env_ipzMyDtOnvju28ePF9cVmgfgchoZ',
 'prj_0hL06cdlv0cUn60xaEjjWDinuEw0','env_0ynBqxdAfE95jcjJxxEDaJBQaEn7',
 'farm-pair-fixture.vercel.app','core-pair-fixture.vercel.app',$2,$3,$4,$5,$6,true)`,
 [marker,farmDeployment,coreDeployment,farmSource,coreSource,validUntilMs+1000]);
 await db.query("insert into public.farm_v2_friend_batch_candidate_member_v1 values($1,$2,$3,true)",[marker,actorId,targetId]);
 await db.query("insert into public.farm_v2_friend_batch_candidate_verifier_v1 values($1,$2)",[marker,keyId]);
 await db.query("insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values($1,$2,$3,'FRIEND:ASSIST','OPEN'),($4,$5,$3,'FRIEND:ASSIST','OPEN')",[operationId,actorId,requestId,targetOperationId,targetId]);
 await db.query("insert into public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start) values($1,$2,$3,$4,$5,$6,'ASSIST',$7)",[operationId,targetOperationId,actorId,targetId,parentId,requestId,dayStart]);
 await db.exec("set neon.project_id='cool-heart-51218275';set neon.branch_id='br-billowing-star-bi0jjh9p'");
 assert.equal(await verified(expected,signed),null,"spoofed session metadata cannot bypass native target");
 // Swap only native cluster attestation inside this ephemeral in-memory PostgreSQL.
 await db.exec("create or replace function public.farm_v2_friend_batch_candidate_native_target_v1() returns boolean language sql stable security invoker set search_path=pg_catalog as $$ select current_database()='template1' and inet_server_addr() is null $$");
 const rows=async()=> (await db.query("select signed_grant_digest,signing_key_id,valid_until_ms from public.farm_v2_friend_batch_candidate_hold_v1")).rows;
 const wrongSource=makeCandidatePrivateHeldOwnerVerifier({makeVerifyAndBindHeldGrant,pins,publicKey,ownerPool,farmSource:"c".repeat(40),coreSource,now});
 assert.equal(await wrongSource(expected,signed),null);
 const alternate=generateKeyPairSync("ed25519");
 const alternateId=heldPublicKeyFingerprint(alternate.publicKey), alternatePins={...pins,keyId:alternateId};
 const differentIssuer=makeHeldTranscriptIssuer({pins:alternatePins,getSigningKey:async()=>alternate.privateKey,readOrIssueDurable:async()=>
   ({version:1,appId:"qiankun-futian",scope:"farm.friend.batch.held.v1",...expected,required,issuedAtMs,validUntilMs,marker,
    keyId:alternateId,audience:farmDeployment,farmDeployment,coreDeployment,issuerOrigin,effectivePaidCrystals:1,targetPaidCrystals:2})});
 const differentVerifier=makeCandidatePrivateHeldOwnerVerifier({makeVerifyAndBindHeldGrant,pins:alternatePins,
   publicKey:alternate.publicKey,ownerPool,farmSource,coreSource,now});
 assert.equal(await differentVerifier(expected,await differentIssuer(expected,nativeReceipt)),null,"valid Ed25519 under unpinned key cannot bind");
 const privileges=(await db.query("SELECT has_function_privilege('farm_v2_runtime','public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)','EXECUTE') AS call,has_table_privilege('farm_v2_runtime','public.farm_v2_friend_batch_candidate_hold_v1','INSERT') AS write")).rows[0];
 assert.deepEqual(privileges,{call:false,write:false});
 assert.equal((await rows()).length,0);
 loseAck=true;
 assert.equal(await verified(expected,signed),null,"DB commit without ACK doesn't authorize the caller");
 assert.equal((await rows()).length,1,"undo must not fabricate a release after a lost ACK");
 assert.equal(await verified(expected,signed),validUntilMs);
 const witness=await rows();
 assert.equal(witness[0].signed_grant_digest,hash(signed.signedHold));
 assert.equal(witness[0].signing_key_id,keyId);
 currentNonce=randomBytes(32).toString("base64url");
 const altered={...expected,nonce:currentNonce};
 assert.equal(await verified(altered,await issuer(altered,nativeReceipt)),null,"different signed digest on same operation denied");
 assert.equal(await verified({...expected,requestId:requestId+"x"},signed),null,"can't replay under a different child");
 await db.query("update public.farm_v2_friend_batch_candidate_member_v1 set enabled=false where marker=$1",[marker]);
 assert.equal(await verified(expected,signed),null,"revoked member cannot replay digest");
 await db.query("update public.farm_v2_friend_batch_candidate_member_v1 set enabled=true where marker=$1",[marker]);
 await db.query("update public.farm_v2_authorization_attempt set state='FENCED' where id=$1",[targetOperationId]);
 assert.equal(await verified(expected,signed),null);
 await db.query("update public.farm_v2_authorization_attempt set state='OPEN' where id=$1",[targetOperationId]);
 await db.query("update public.farm_v2_friend_batch_candidate_scope_v1 set valid_until_ms=1 where marker=$1",[marker]);
 assert.equal(await verified(expected,signed),null,"DB-owned lease expired");
 await db.query("update public.farm_v2_friend_batch_candidate_scope_v1 set valid_until_ms=$1 where marker=$2",[validUntilMs+1000,marker]);
 await db.exec("begin");
 const action=`FRIEND:ASSIST:${targetId}:AUTO`;
 await db.query("insert into public.farm_v2_mutation(user_id,request_id,action,response,transaction_state) values($1,$2,$3,null,'PENDING')",[actorId,requestId,action]);
 const got=await db.query("select public.farm_v2_friend_batch_lock_pair_candidate_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as allowed",[marker,farmDeployment,coreDeployment,actorId,targetId,parentId,requestId,kind,dayStart,operationId,targetOperationId,validUntilMs]);
 assert.equal(got.rows[0].allowed,true);
 await db.exec("rollback");
 assert.equal((await rows()).length,1);
 console.log("PASS held owner sink: actual Ed25519 before SQL, scope, owner and signing-key pins, digest-only durable bind, lost-ACK/retry, changed child/digest, revoke/permit/expiry refusals, exact 12-arg downstream lock");
}catch(e){console.error(e.message,e.where??e.stack?.split("\n")[1]);process.exitCode=1;}finally{await db.close();}
