import {randomBytes} from 'node:crypto';
import {friendPreviewPair,leaseApproval} from './friend-preview-pair.mjs';
import {verifyFriendCoreProof} from './signed-assertion.mjs';
const uuid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const targetRegex=new RegExp('^/api/farm/v2/friends/('+uuid+')/operation-preview$');
const userRegex=new RegExp('^'+uuid+'$');
const opaque=/^Bearer (fvs1\.[A-Za-z0-9_-]{43})$/;
const reqId=/^[A-Za-z0-9._:-]{1,120}$/;
const noCache={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const reply=(status,body)=>Response.json(body,{status,headers:noCache});
const closed=()=>reply(404,{error:'FARM_FRIEND_PREVIEW_CLOSED'});
function fromBody(raw) {
 try{
  if(typeof raw!=='string'||raw.length>64)return null;
  const p=JSON.parse(raw);
  return p!==null&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length===1&&
    (p.kind==='ASSIST'||p.kind==='BORROW')?p.kind:null;
 }catch{return null;}
}
function readSafeNativeReceipt(raw,kind){
 if(!raw||raw.kind!==kind||typeof raw.successful!=='boolean'||!Array.isArray(raw.landIds)||
    new Set(raw.landIds).size!==raw.landIds.length||
    raw.landIds.length>(kind==='BORROW'?2:5)||raw.successful!==(raw.landIds.length>0)||
    raw.landIds.some(i=>!Number.isSafeInteger(i)||i<(kind==='BORROW'?2:1)||i>5))return null;
 return {kind,successful:raw.successful,landIds:[...raw.landIds]};
}
const leaseIdentity=(s,d)=>d&&d.marker===s.marker&&d.farmDeployment===s.farmDeployment&&
 d.validUntil===s.expires&&d.isSyntheticOnly===true&&d.dbName===s.dbName;

/** Routes only protected candidate requests. No default app or proof route
 * registers this function. The sealed configuration and dependencies come from
 * server code; absent config, installer, or trusted Core route results in 404. */
export function createHostedFriendHandler(seal,deps) {
 return async request=>{
  const match=request.method==='POST'&&targetRegex.exec(request.url??'');
  if(!match||!seal)return closed();
  const scope=friendPreviewPair(deps.env(),seal.pin,request.receivedHost,deps.now());
  if(!scope||request.headers.get('origin')!==scope.coreOrigin)return closed();
  const credential=opaque.exec(request.headers.get('authorization')??'');
  if(!credential||request.headers.has('x-launch-token'))return reply(401,{error:'MISSING_LAUNCH_TOKEN'});
  const requestId=request.headers.get('x-request-id')??'';
  if(!reqId.test(requestId)||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))
    return reply(400,{error:'INVALID_FRIEND_REQUEST'});
  let body;
  try { body=fromBody(await request.body()); }catch {}
  if(!body)return reply(400,{error:'INVALID_FRIEND_REQUEST'});
  try {
   // Prove prerequisites before sending any player credential to the peer.
   const db=await deps.getCurrentIsolation(scope);
   if(!leaseIdentity(scope,db)||deps.now()>=scope.expires)return closed();
   const identity=await deps.authenticate(credential[1],scope);
   if(!identity||identity.appId!=='qiankun-futian'||!userRegex.test(identity.userId??'')||
      !(Date.parse(identity.expiresAt)>deps.now()))return reply(401,{error:'INVALID_LAUNCH_IDENTITY'});
   if(identity.userId===match[1])return reply(400,{error:'INVALID_FRIEND_REQUEST'});
   const nonce=randomBytes(32).toString('base64url');
   const compact=await deps.getCorePairingProof({scope,nonce});
   const verified=verifyFriendCoreProof(compact,scope,seal,nonce,deps.now());
   if(!leaseApproval(scope,db,verified,deps.now()))return closed();
   // Use the ordinary Core mutual-friend fence in this adapter, and lock the
   // scope and both authorized synthetic participants again *inside* the
   // staged mutation's SQL transaction. A normal HTTP request cannot choose
   // a different recipient, field, quota, time, database, or authority.
   const result=await deps.settleInsideVerifiedTransaction({
    userId:identity.userId,targetId:match[1],launchToken:credential[1],requestId,kind:body,
    scope,pairCore:verified,
   });
   const safe=readSafeNativeReceipt(result,body);
   return safe?reply(200,safe):reply(503,{error:'FARM_FRIEND_RECEIPT_UNCONFIRMED'});
  }catch(error){
   const reason=error instanceof Error?error.message:'';
   if(reason==='MUTUAL_FRIEND_REQUIRED')return reply(403,{error:reason});
   if(reason==='FARM_FRIEND_PREVIEW_LEASE_EXPIRED')return closed();
   if(reason==='REQUEST_ID_ACTION_MISMATCH'||reason==='FARM_TALISMAN_PROTECTED'||reason==='TARGET_FARMER_ACTIVE'||
      reason==='ASSIST_FRIEND_COOLDOWN'||reason==='BORROW_FRIEND_COOLDOWN'||reason==='ASSIST_DAILY_LIMIT'||reason==='BORROW_DAILY_LIMIT')
    return reply(409,{error:reason});
   return reply(503,{error:'FARM_FRIEND_RECEIPT_UNCONFIRMED'});
  }
 };
}
