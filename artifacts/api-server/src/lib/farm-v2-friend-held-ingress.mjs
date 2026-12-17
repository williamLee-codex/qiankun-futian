import {createHash,createPublicKey,verify} from "node:crypto";
const scope="farm.friend.batch.held.v1",appId="qiankun-futian";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const nonceRe=/^[a-zA-Z0-9_-]{43}$/;
const keyRe=/^[a-f0-9]{64}$/;
const deployment=/^dpl_[A-Za-z0-9]{8,64}$/;
const textKeys="actorId,appId,audience,coreDeployment,dayStart,effectivePaidCrystals,farmDeployment,issuedAtMs,issuerOrigin,keyId,kind,marker,nonce,operationId,parentId,requestId,required,scope,targetId,targetOperationId,targetPaidCrystals,validUntilMs,version";
const binding=["actorId","targetId","kind","parentId","requestId","dayStart","operationId","targetOperationId","nonce"];
const denied=()=>{throw Error("FARM_FRIEND_HELD_TRANSCRIPT_UNAVAILABLE")};
const hash=x=>createHash("sha256").update(x).digest("hex");
const ordered=x=>JSON.stringify(Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])));
const isId=x=>typeof x==="string"&&uuid.test(x);
const farmDay=t=>Math.floor((t+10800000)/86400000)*86400000-10800000;
const price=x=>Number.isInteger(x)&&x>=0&&x<=2147483647;
const candidateOrigin=x=>{
 try{const u=new URL(x);return u.origin===x&&u.protocol==="https:"&&u.hostname.endsWith(".vercel.app")&&
  !u.hostname.includes("gwim8ol3j")&&!u.hostname.includes("r4kvz0i8s")&&!u.port&&!u.username&&!u.password;}
 catch{return false}
};
export const heldPublicKeyFingerprint=publicKey=>hash((publicKey?.type==="public"?publicKey:createPublicKey(publicKey)).export({type:"spki",format:"der"}));
function pinsOk(p){
 return p&&isId(p.marker)&&keyRe.test(p.keyId??"")&&deployment.test(p.farmDeployment??"")&&deployment.test(p.coreDeployment??"")&&
   p.farmDeployment!==p.coreDeployment&&candidateOrigin(p.issuerOrigin)&&p.environmentSlug==="fixed664-qa";
}
function childKey(x){
 const h=hash(JSON.stringify([x.kind==="BORROW"?"farm.v2.borrow.all.v1":"farm.v2.assist.all.v1",x.actorId,x.parentId,x.targetId]));
 return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
}
function bound(x,expected,p,now){
 return pinsOk(p)&&x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join()===textKeys&&
  x.version===1&&x.appId===appId&&x.scope===scope&&x.audience===p.farmDeployment&&x.farmDeployment===p.farmDeployment&&
  x.coreDeployment===p.coreDeployment&&x.marker===p.marker&&x.issuerOrigin===p.issuerOrigin&&x.keyId===p.keyId&&
  binding.every(k=>x[k]===expected?.[k])&&nonceRe.test(x.nonce??"")&&
  [x.actorId,x.targetId,x.parentId,x.operationId,x.targetOperationId].every(isId)&&
  x.actorId!==x.targetId&&x.operationId!==x.targetOperationId&&
  ((x.kind==="ASSIST"&&x.required===30)||(x.kind==="BORROW"&&x.required===50))&&
  x.requestId==="farm-"+x.kind.toLowerCase()+"-all:"+x.dayStart+":"+childKey(x)&&
  Number.isSafeInteger(x.issuedAtMs)&&Number.isSafeInteger(x.validUntilMs)&&
  x.issuedAtMs<=now&&now<x.validUntilMs&&x.validUntilMs-x.issuedAtMs<=60000&&
  farmDay(x.issuedAtMs)===x.dayStart&&farmDay(now)===x.dayStart&&x.validUntilMs<=x.dayStart+86400000&&
  price(x.effectivePaidCrystals)&&price(x.targetPaidCrystals);
}
/** Farm verifier + trusted owner-only digest sink for 601533. Capability is
 * never reflected to a browser or logged. Successful sink means committed. */
export function makeVerifyAndBindHeldGrant({pins,publicKey,persistVerifiedOwnerDigest,now=Date.now}){
 return async(expected,reply)=>{
  try{
   if(!pinsOk(pins)||typeof persistVerifiedOwnerDigest!=="function"||publicKey?.type!=="public"||
      publicKey.asymmetricKeyType!=="ed25519"||heldPublicKeyFingerprint(publicKey)!==pins.keyId)return null;
   const s=reply?.signedHold;
   if(typeof s!=="string"||s.length>4600||!/^phg1\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]{86}$/.test(s))return null;
   const [,p,auth]=s.split(".");
   if(!verify(null,Buffer.from("phg1."+p),publicKey,Buffer.from(auth,"base64url")))return null;
   const payload=JSON.parse(Buffer.from(p,"base64url").toString("utf8"));
   if(Buffer.from(ordered(payload)).toString("base64url")!==p||!bound(payload,expected,pins,now())||
      payload.operationId!==reply.operationId||payload.targetOperationId!==reply.targetOperationId||
      payload.effectivePaidCrystals!==reply.effectivePaidCrystals||payload.targetPaidCrystals!==reply.targetPaidCrystals||
      reply.membership?.held!==true||reply.membership.kind!==payload.kind||reply.membership.parentId!==payload.parentId||
      reply.membership.dayStart!==payload.dayStart||reply.membership.required!==payload.required)return null;
   const digest=hash(s);
   const saved=await persistVerifiedOwnerDigest({transcript:payload,digest});
   if(saved?.committed!==true||saved.digest!==digest||saved.operationId!==payload.operationId||
      saved.validUntilMs!==payload.validUntilMs||now()>=payload.validUntilMs)return null;
   return payload.validUntilMs;
  }catch{return null}
 };
}

const minimalKeys=["actorId","audience","coreDeployment","dayStart","farmDeployment","issuedAtMs","issuerOrigin","keyId",
 "kind","marker","operationId","parentId","requestId","required","targetId","targetOperationId","validUntilMs"];
const sql="select farm_v2_friend_candidate_journal_v1.bind_candidate_hold($1::text,$2::jsonb,$3::text) as bound";

/** The verifier writes only independently verified Core evidence; the app
 * login has no ability to mint, replace or attach these hold records. */
export function makeScopedCandidateHeldVerifier({pins,key,cap,attestedVerifierQuery,checkScope,now=Date.now}){
 return makeVerifyAndBindHeldGrant({pins,publicKey:key,now,async persistVerifiedOwnerDigest({transcript,digest}){
  if(!nonceRe.test(cap?.opaque??"")||!Number.isSafeInteger(cap.expiresAt)||now()>=cap.expiresAt||
     !await checkScope()||typeof attestedVerifierQuery!=="function")return null;
  const minimal=Object.fromEntries(minimalKeys.map(k=>[k,transcript[k]]));
  const q=await attestedVerifierQuery(sql,[hash(cap.opaque),JSON.stringify(minimal),digest]);
  const row=q?.rows?.length===1?q.rows[0].bound:null;
  if(!row||Object.keys(row).sort().join()!=="digest,operationId,validUntilMs"||
     !await checkScope()||now()>=cap.expiresAt)return null;
  // The dedicated capability query is autocommit; it does not return until
  // the database has committed the lambda call.
  return {...row,committed:true};
 }});
}
