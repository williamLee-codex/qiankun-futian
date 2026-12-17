import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,createHash,sign} from "node:crypto";
import * as ack from "./farm-v2-friend-committed-ack.mjs";
const k=generateKeyPairSync("ed25519"),wrong=generateKeyPairSync("ed25519");
const finger=key=>createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex");
const id=n=>"aaaaaaaa-aaaa-4aaa-8aaa-"+String(n).padStart(12,"0");
const now=Date.UTC(2026,11,17,6),dayStart=Date.UTC(2026,11,16,21);
const pair={actorId:id(1),targetId:id(2),parentId:id(3),operationId:id(4),targetOperationId:id(5),kind:"ASSIST",dayStart,requestId:""};
const h=createHash("sha256").update(JSON.stringify(["farm.v2.assist.all.v1",pair.actorId,pair.parentId,pair.targetId])).digest("hex");
pair.requestId="farm-assist-all:"+dayStart+":"+[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
const expected={pair,farmDeployment:"dpl_Farmabcdefghijk",coreDeployment:"dpl_Coreabcdefghijk",marker:id(6),receiptSha256:"a".repeat(64)};
const doc={...expected,app:"qiankun-futian",scope:"farm.friend.batch.end.committed.v1",aud:expected.farmDeployment,issued:now,expires:now+12000};
const compact=(claims,key=k.privateKey)=>{const p=Buffer.from(JSON.stringify(claims)).toString("base64url");return p+"."+sign(null,Buffer.from(p),key).toString("base64url")};
const opts={expected,key:k.publicKey,fingerprint:finger(k.publicKey),now,scopeExpires:now+12000};
test("accept only the signed durable acknowledgment for the same local receipt",()=>{
 assert.equal(ack.verifyCommittedEnd(compact(doc),opts),true);
 for(const token of [
  compact({...doc,receiptSha256:"b".repeat(64)}),compact({...doc,pair:{...pair,targetOperationId:id(9)}}),
  compact({...doc,scope:"farm.friend.batch.end.v1"}),compact({...doc,aud:doc.coreDeployment}),
  compact({...doc,expires:doc.expires+1}),compact({...doc,unexpected:true}),compact(doc,wrong.privateKey)
 ])assert.equal(ack.verifyCommittedEnd(token,opts),false);
 assert.equal(ack.verifyCommittedEnd(compact(doc),{...opts,now:doc.expires}),false);
 assert.equal(ack.verifyCommittedEnd(compact(doc),{...opts,fingerprint:finger(wrong.publicKey)}),false);
});
