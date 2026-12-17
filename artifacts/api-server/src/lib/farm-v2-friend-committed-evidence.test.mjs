import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,createHash,sign,verify} from "node:crypto";
import * as evidence from "./farm-v2-friend-committed-ack.mjs";
const core=generateKeyPairSync("ed25519"),farm=generateKeyPairSync("ed25519");
const fpr=key=>createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex");
const id=n=>"aaaaaaaa-aaaa-4aaa-8aaa-"+String(n).padStart(12,"0");
const now=Date.UTC(2026,11,17,6),dayStart=Date.UTC(2026,11,16,21);
const pair={actorId:id(1),targetId:id(2),parentId:id(3),operationId:id(4),targetOperationId:id(5),kind:"ASSIST",dayStart,requestId:""};
const h=createHash("sha256").update(JSON.stringify(["farm.v2.assist.all.v1",pair.actorId,pair.parentId,pair.targetId])).digest("hex");
pair.requestId="farm-assist-all:"+dayStart+":"+[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
const pins={farmDeployment:"dpl_Farmabcdefghijk",coreDeployment:"dpl_Coreabcdefghijk",marker:id(6)};
const claim={...pins,pair,app:"qiankun-futian",scope:"farm.friend.batch.end.v1",aud:pins.farmDeployment,
 issued:now,expires:now+12000,nonce:"f".repeat(32)};
const compact=c=>{const p=Buffer.from(JSON.stringify(c)).toString("base64url");return p+"."+sign(null,Buffer.from(p),core.privateKey).toString("base64url")};
test("Farm signs Core challenge only for the independently read committed receipt",async()=>{
 let reads=0;
 const signer=evidence.makeCommittedEndEvidenceSigner({pins,cap:{actorId:pair.actorId,requestId:pair.parentId,kind:pair.kind,
  marker:pins.marker,expiresAt:now+30000},coreVerify:core.publicKey,coreFingerprint:fpr(core.publicKey),
  farmSign:farm.privateKey,farmFingerprint:fpr(farm.publicKey),now:()=>now+5,checkPrivateScope:async()=>true,
  readCommittedChild:async(target,day)=>{reads++;assert.deepEqual([target,day],[pair.targetId,dayStart]);
   return {operationId:pair.operationId,targetOperationId:pair.targetOperationId,receipt:{oneClick:true,successful:true,landIds:[1,3]}};
  }});
 for(const c of [{...claim,aud:pins.coreDeployment},{...claim,pair:{...pair,parentId:id(8)}},{...claim,issued:now+7000,expires:now+19000},{...claim,evidence:{outcome:"COMMITTED"}}])
  assert.equal(await signer(compact(c),pair),null);
 assert.equal(reads,0);
 const token=await signer(compact(claim),pair);
 const [payload,sig]=token.split(".");
 assert.equal(verify(null,Buffer.from(payload),farm.publicKey,Buffer.from(sig,"base64url")),true);
 assert.deepEqual(JSON.parse(Buffer.from(payload,"base64url")),{...claim,aud:pins.coreDeployment,evidence:{
  outcome:"COMMITTED",receiptSha256:createHash("sha256").update(JSON.stringify([true,true,[1,3]])).digest("hex"),
 }});
 assert.equal(reads,1);
});
