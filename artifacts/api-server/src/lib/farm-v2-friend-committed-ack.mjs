import {createHash,verify} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
const hex=/^[a-f0-9]{64}$/;
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const deployment=/^dpl_[a-zA-Z0-9]{8,64}$/;
const fday=t=>Math.floor((t+10800000)/86400000)*86400000-10800000;
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join()===keys;
const pairKeys="actorId,dayStart,kind,operationId,parentId,requestId,targetId,targetOperationId";

// Server-only: expected is derived from an independently read local receipt,
// not the remote response. No proof grants direct database access.
export function verifyCommittedEnd(token,{expected,key,fingerprint,now,scopeExpires}){
 try{
  if(typeof token!=="string"||token.length>3500||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(token)||
    key?.type!=="public"||key.asymmetricKeyType!=="ed25519"||!hex.test(fingerprint)||
    createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex")!==fingerprint)return false;
  const [data,sig]=token.split(".");
  const bytes=Buffer.from(sig,"base64url");
  if(bytes.toString("base64url")!==sig||!verify(null,Buffer.from(data),key,bytes))return false;
  const v=JSON.parse(Buffer.from(data,"base64url").toString("utf8"));
  const p=expected.pair;
  if(!exact(p,pairKeys)||![p.actorId,p.targetId,p.parentId,p.operationId,p.targetOperationId].every(v=>id.test(v??""))||
    p.actorId===p.targetId||p.operationId===p.targetOperationId||!["ASSIST","BORROW"].includes(p.kind)||
    !Number.isSafeInteger(now)||!Number.isSafeInteger(scopeExpires)||p.dayStart!==fday(now)||
    !deployment.test(expected.farmDeployment??"")||!deployment.test(expected.coreDeployment??"")||
    expected.farmDeployment===expected.coreDeployment||!id.test(expected.marker??"")||!hex.test(expected.receiptSha256??""))return false;
  const kind=p.kind.toLowerCase();
  const h=createHash("sha256").update(JSON.stringify(["farm.v2."+kind+".all.v1",p.actorId,p.parentId,p.targetId])).digest("hex");
  const child=[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
  if(p.requestId!=="farm-"+kind+"-all:"+p.dayStart+":"+child)return false;
  return !!(exact(v,"app,aud,coreDeployment,expires,farmDeployment,issued,marker,pair,receiptSha256,scope")&&
    v.app==="qiankun-futian"&&v.scope==="farm.friend.batch.end.committed.v1"&&
    v.aud===expected.farmDeployment&&v.farmDeployment===expected.farmDeployment&&
    v.coreDeployment===expected.coreDeployment&&v.marker===expected.marker&&
    v.receiptSha256===expected.receiptSha256&&isDeepStrictEqual(v.pair,p)&&
    Number.isSafeInteger(v.issued)&&Number.isSafeInteger(v.expires)&&
    p.dayStart===fday(v.issued)&&v.issued<=now&&now<v.expires&&
    v.expires<=Math.min(v.issued+12000,scopeExpires));
 }catch{return false;}
}
