import { createHash,createPublicKey,timingSafeEqual,verify } from 'node:crypto';

const tokenPart=/^[A-Za-z0-9_-]+$/;
const digest=/^[0-9a-f]{64}$/;
const proofObjects=new WeakSet();
export const isVerifiedCoreProof=(proof)=>proofObjects.has(proof);
const n43=/^[A-Za-z0-9_-]{43}$/;
const fields=['iss','aud','marker','farmDeployment','coreDeployment','coreProject','nonce','iat','expires'];
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&
 Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const time=v=>Number.isSafeInteger(v)&&v>0;

/** Verifies a proof from a *separate authenticated Core preview*. Public key and
 * key fingerprint come from the sealed deploy configuration, never a request.
 * The nonce must come from this server's current handshake. This proof does
 * not grant farm roles or replace the normal signed-in friend authorization. */
export function verifyFriendCoreProof(compact,scope,fromSeal,nonce,now){
 if(typeof compact!=='string'||compact.length>4096||!scope||!n43.test(nonce??'')||
   !time(now)||now>=scope.expires||!fromSeal||!Buffer.isBuffer(fromSeal.key)||
   fromSeal.key.length>128||!digest.test(fromSeal.fp??''))return null;
 const parts=compact.split('.');
 if(parts.length!==3||parts.some(ch=>!tokenPart.test(ch)))return null;
 try{
  const [h,p,s]=parts.map(t=>Buffer.from(t,'base64url'));
  if([h,p,s].some((asset,i)=>asset.toString('base64url')!==parts[i])||s.length!==64||
    !timingSafeEqual(createHash('sha256').update(fromSeal.key).digest(),Buffer.from(fromSeal.fp,'hex')))return null;
  const head=JSON.parse(h.toString('utf8'));
  if(!exact(head,['alg','typ'])||head.alg!=='EdDSA'||head.typ!=='JWT')return null;
  const key=createPublicKey({key:fromSeal.key,format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(parts[0]+'.'+parts[1]),key,s))return null;
  const body=JSON.parse(p.toString('utf8'));
  if(!exact(body,fields)||body.iss!==scope.coreOrigin||body.aud!==scope.farmHost||body.marker!==scope.marker||
   body.coreProject!==scope.coreProject||body.farmDeployment!==scope.farmDeployment||body.coreDeployment!==scope.coreDeployment||
   body.nonce!==nonce||!time(body.iat)||!time(body.expires)||body.iat>now||now-body.iat>90_000||
   body.expires<=now||body.expires>scope.expires||body.expires-body.iat>90_000)return null;
  const {marker,aud,farmDeployment,coreDeployment,coreProject,expires}=body;
  const verified=Object.freeze({marker,aud,farmDeployment,coreDeployment,coreProject,expires,verified:true});
  proofObjects.add(verified);
  return verified;
 }catch{return null;}
}
