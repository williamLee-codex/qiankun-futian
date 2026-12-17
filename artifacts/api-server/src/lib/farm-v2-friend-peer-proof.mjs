import {createHash,randomBytes,verify} from "node:crypto";
const claimKeys="actorId,appId,audience,challenge,coreDeployment,coreOrigin,coreSource,expiresAt,farmDeployment,farmOrigin,farmSource,issuedAt,issuerRef,keyId,kind,marker,profile,requestId,scope";
const pins=["actorId","marker","farmDeployment","coreDeployment","farmSource","coreSource","requestId","kind"];
const hex=/^[a-f0-9]{64}$/;
const deploy=/^dpl_[A-Za-z0-9]{20,40}$/;
const origin=x=>typeof x==="string"&&/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(x)&&!/(gwim8ol3j|r4kvz0i8s)/.test(x);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fvs=/^fvs1\.[A-Za-z0-9_-]{43}$/;

export function verifyCandidateCorePeerProof(token,p){
 try{
  if(typeof token!=="string"||token.length>3400||!/^qfp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(token)||
     p.key?.type!=="public"||p.key.asymmetricKeyType!=="ed25519"||!hex.test(p.fingerprint??"")||
     createHash("sha256").update(p.key.export({type:"spki",format:"der"})).digest("hex")!==p.fingerprint)return null;
  const [,data,sig]=token.split(".");
  const bytes=Buffer.from(sig,"base64url");
  if(bytes.toString("base64url")!==sig||!verify(null,Buffer.from("qfp1."+data),p.key,bytes))return null;
  const x=JSON.parse(Buffer.from(data,"base64url").toString("utf8"));
  if(!x||typeof x!=="object"||Object.keys(x).sort().join()!==claimKeys||
     Buffer.from(JSON.stringify(Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])))).toString("base64url")!==data||
     x.appId!=="qiankun-futian"||x.profile!=="fixed664-qa"||x.issuerRef!=="jfedyxmfnhghwvszsycg"||
     x.scope!=="farm.friend.batch.peer.v1"||x.audience!==p.expected.farmDeployment||x.keyId!==p.fingerprint||
     x.challenge!==p.challenge||x.coreOrigin!==p.coreOrigin||x.farmOrigin!==p.farmOrigin||
     !pins.every(k=>x[k]===p.expected[k])||!Number.isSafeInteger(x.issuedAt)||!Number.isSafeInteger(x.expiresAt)||
     !Number.isSafeInteger(p.now)||!Number.isSafeInteger(p.scopeExpires)||
     x.issuedAt>p.now||x.expiresAt<=p.now||x.expiresAt>Math.min(x.issuedAt+30000,p.scopeExpires))return null;
  return Object.freeze(x);
 }catch{return null;}
}

/** Verifier for the existing short-lived Farm journal issuer. The endpoint
 * is always the pinned custom QA Core origin, never a caller supplied URL. */
export function makeFarmScopedPeerProof({
 scope,key,fingerprint,launchToken,sharedSecret,sendPlatform,checkScope,now=Date.now,
}){
 return async(expected,upstream)=>{
  try{
   const coreOrigin=scope?.coreOrigin,farmOrigin=scope?.farmOrigin;
   if(!origin(coreOrigin)||!origin(farmOrigin)||coreOrigin===farmOrigin||scope.profile!=="fixed664-qa"||
      ![scope.farmDeployment,scope.coreDeployment].every(x=>deploy.test(x??""))||scope.farmDeployment===scope.coreDeployment||
      !uuid.test(expected.actorId??"")||!uuid.test(expected.requestId??"")||!["ASSIST","BORROW"].includes(expected.kind)||
      !scope.qaActors.includes(expected.actorId)||!pins.slice(1,6).every(k=>scope[k]===expected[k])||
      !fvs.test(launchToken??"")||typeof sharedSecret!=="string"||!sharedSecret.trim()||
      typeof sendPlatform!=="function"||typeof checkScope!=="function"||
      now()>=scope.expiresAt||upstream?.aborted||!await checkScope())return null;
   const timeout=AbortSignal.timeout(5000),signal=upstream?AbortSignal.any([upstream,timeout]):timeout;
   const challenge=randomBytes(32).toString("base64url");
   const response=await sendPlatform(new URL("/api/replit/farm-v2/friends/fixed664-qa/peer-proof",coreOrigin),{
     method:"POST",cache:"no-store",redirect:"error",signal,
     headers:{"content-type":"application/json","x-farm-v2-shared-secret":sharedSecret},
     body:JSON.stringify({requestId:expected.requestId,kind:expected.kind,launchToken,challenge}),
   });
   if(!response.ok||signal.aborted||!/^application\/json(?:;|$)/i.test(response.headers.get("content-type")??""))return null;
   const body=await response.json();
   if(!body||Object.keys(body).join()!=="proof"||signal.aborted||!await checkScope())return null;
   return verifyCandidateCorePeerProof(body.proof,{key,fingerprint,now:now(),scopeExpires:scope.expiresAt,
     coreOrigin,farmOrigin,challenge,expected});
  }catch{return null;}
 };
}
