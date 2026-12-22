import {createHash,sign,verify} from "node:crypto";

const fields=["operationId","actorId","captainId","teamId","week","captainSeatedAt","requestId"];
const roles=["core","farm"];
const purpose={core:new Set(["created","existing","refused","reverted","confirmed","confirmed_existing"]),
 farm:new Set(["reserve","admitted","refused"])};
const domain="farm-terrace-random-provider-receipt-v1";
const maxLifetimeMs=15000;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const field=/^[A-Za-z0-9._:-]{1,120}$/;
const token=/^[0-9a-zA-Z_-]+$/;
const opposite=s=>s==="farm"?"core":"farm";
const fp=k=>createHash("sha256").update(k.export({type:"spki",format:"der"})).digest("hex");
const policy=(p,side)=>roles.includes(side)&&field.test(p?.channel??"")&&
 ["core","farm"].every(s=>/^[a-f0-9]{64}$/.test(p.keys?.[s]??"")&&field.test(p.peers?.[s]??""))&&
 p.keys.core!==p.keys.farm&&p.peers.core!==p.peers.farm;
const shape=x=>x&&fields.slice(0,4).every(k=>uuid.test(x[k]??""))&&x.actorId!==x.captainId&&
 /^\d{4}-\d{2}-\d{2}$/.test(x.week??"")&&Number.isFinite(Date.parse(x.captainSeatedAt??""))&&field.test(x.requestId??"");
const allowed=(side,x)=>shape(x)&&purpose[side].has(x.action)&&field.test(x.receipt??"")&&
 (side==="core"?uuid.test(x.receipt)&&!x.coreReceipt:
  x.action==="reserve"?x.receipt==="reserve:"+x.operationId&&!x.coreReceipt:
  uuid.test(x.coreReceipt??"")&&(x.action==="admitted"?x.receipt==="admit:"+x.operationId:
   ["week_closed","captain_replaced","captain_opted_out","team_full","weekly_lane_full"].some(r=>x.receipt==="refuse:"+x.operationId+":"+r)));
const canonical=(p,side,x,issuedAt,expiresAt)=>({
 domain,channel:p.channel,provider:side,audience:opposite(side),providerIdentity:p.peers[side],audienceIdentity:p.peers[opposite(side)],
 keyId:p.keys[side],audienceKeyId:p.keys[opposite(side)],
 ...Object.fromEntries(fields.map(k=>[k,x[k]])),action:x.action,receipt:x.receipt,
 ...(x.coreReceipt?{coreReceipt:x.coreReceipt}:{}),issuedAt,expiresAt
});
function fixed(p){
 return Object.freeze({channel:p.channel,keys:Object.freeze({...p.keys}),peers:Object.freeze({...p.peers})});
}
export function makeTerraceRandomReceiptSigner({privateKey,publicKey,side,pins,clock=Date.now}){
 if(!policy(pins,side)||privateKey?.type!=="private"||privateKey.asymmetricKeyType!=="ed25519"||
    publicKey?.type!=="public"||publicKey.asymmetricKeyType!=="ed25519"||fp(publicKey)!==pins.keys[side])throw Error("TERRACE_RANDOM_RECEIPT_CLOSED");
 const p=fixed(pins);
 return input=>{
  if(!allowed(side,input))throw Error("TERRACE_RANDOM_RECEIPT_CLOSED");
  const issuedAt=clock();
  if(!Number.isSafeInteger(issuedAt)||issuedAt<0||!Number.isSafeInteger(issuedAt+maxLifetimeMs))throw Error("TERRACE_RANDOM_RECEIPT_CLOSED");
  const bytes=Buffer.from(JSON.stringify(canonical(p,side,input,issuedAt,issuedAt+maxLifetimeMs)),"utf8");
  const raw=sign(null,bytes,privateKey);
  if(!verify(null,bytes,publicKey,raw))throw Error("TERRACE_RANDOM_RECEIPT_CLOSED");
  return Object.freeze({payload:bytes.toString("base64url"),signature:raw.toString("base64url")});
 };
}
export function makeTerraceRandomReceiptVerifier({publicKey,side,pins,clock=Date.now}){
 if(!policy(pins,side)||publicKey?.type!=="public"||publicKey.asymmetricKeyType!=="ed25519"||
    fp(publicKey)!==pins.keys[opposite(side)])throw Error("TERRACE_RANDOM_RECEIPT_CLOSED");
 const p=fixed(pins),sender=opposite(side);
 return raw=>{
  if(!raw||Object.keys(raw).sort().join(",")!=="payload,signature"||
     typeof raw.payload!=="string"||!token.test(raw.payload)||raw.payload.length>4096||
     typeof raw.signature!=="string"||raw.signature.length!==86||!token.test(raw.signature))return null;
  const b=Buffer.from(raw.payload,"base64url"),sig=Buffer.from(raw.signature,"base64url");
  if(b.toString("base64url")!==raw.payload||sig.toString("base64url")!==raw.signature||!verify(null,b,publicKey,sig))return null;
  let x;try{x=JSON.parse(b.toString("utf8"));}catch{return null}
  if(!allowed(sender,x)||!Number.isSafeInteger(x.issuedAt)||!Number.isSafeInteger(x.expiresAt))return null;
  const now=clock();
  if(!Number.isSafeInteger(now)||x.issuedAt<0||now<x.issuedAt||now>=x.expiresAt||
      x.expiresAt<=x.issuedAt||x.expiresAt-x.issuedAt>maxLifetimeMs)return null;
  if(JSON.stringify(canonical(p,sender,x,x.issuedAt,x.expiresAt))!==b.toString("utf8"))return null;
  return Object.freeze({...x,...(sender==="core"?{status:x.action}:{})});
 };
}
