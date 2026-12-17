import {Router} from 'express';
import {pool} from '@workspace/db';
import {farmV2PlatformFetch} from '../farm-v2-platform-fetch.ts';
import {farmV2PlatformConnection,farmV2OperationBridgeHeaders} from '../farm-v2-platform.ts';
import {withFarmFriendAuthority} from '../farm-v2-friend-authority.ts';
import {mutateFarmV2FriendHostedPreview} from '../farm-v2-friend-actions.ts';
import {createHostedFriendHandler} from './friend-hosted-route.mjs';
import {sameAuthorizedPreviewPool} from './release-pair-edge.mjs';

/** Candidate assembly, intentionally NOT imported by the default Farm router.
 * seal comes from trusted server/deployment context, never any HTTP field. */
export function assembleHostedFriendPreview(seal) {
 const router=Router();
 async function coreJson(scope,path,body,headers={}){
  const {base}=farmV2PlatformConnection();
  if(base.origin!==scope.coreOrigin)throw Error('FARM_FRIEND_PREVIEW_LEASE_EXPIRED');
  const reply=await farmV2PlatformFetch(new URL(path,base),{
   method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000),
  });
  return {ok:reply.ok,body:reply.ok?await reply.json():null};
 }
 const handler=createHostedFriendHandler(seal,{
  now:Date.now,
  env:()=>process.env,
  async getCurrentIsolation(scope){
   if(!sameAuthorizedPreviewPool(process.env,scope,pool.options))return null;
   const {rows}=await pool.query('select public.farm_v2_friend_preview_probe_qa($1::uuid,$2::text,$3::text) as proof',
     [scope.marker,scope.farmDeployment,scope.coreDeployment]);
   return rows[0]?.proof??null;
  },
  async authenticate(token,scope){
   const {sessionSecretHeader,sessionSecret}=farmV2PlatformConnection();
   if(sessionSecretHeader!=='x-farm-v2-shared-secret'||!sessionSecret)return null;
   const result=await coreJson(scope,'/api/replit/farm-v2/identity',{launchToken:token,farmV2:true},{[sessionSecretHeader]:sessionSecret});
   return result.body;
  },
  async getCorePairingProof({scope,nonce}){
   const exactPeer=process.env.FARM_FRIEND_PREVIEW_PEER_SECRET;
   if(!/^[a-zA-Z0-9_-]{43,128}$/.test(exactPeer??''))return null;
   const result=await coreJson(scope,'/api/replit/farm-v2/friends/peer-assertion-preview',{
    nonce,marker:scope.marker,farmDeployment:scope.farmDeployment,coreDeployment:scope.coreDeployment,
   },{'x-farm-friend-peer':exactPeer});
   return result.body?.assertion;
  },
  async settleInsideVerifiedTransaction(input){
   const {scope,requestId,targetId,userId,kind,launchToken,pairCore}=input;
   const {secret}=farmV2PlatformConnection();
   const op={userId,targetId,kind,requestId,launchToken};
   const receipt=await withFarmFriendAuthority(op,async()=>mutateFarmV2FriendHostedPreview(op,async()=>{
    const roster=await coreJson(scope,'/api/replit/farm-v2/friends/roster-preview',{launchToken},
      farmV2OperationBridgeHeaders(launchToken,secret));
    return roster.body;
   },{
    marker:scope.marker,farmDeployment:scope.farmDeployment,coreDeployment:scope.coreDeployment,
    expires:scope.expires,coreProofExpires:pairCore.expires,
   }));
   if(!('oneClick' in receipt)||receipt.oneClick!==true)throw Error('FARM_FRIEND_RECEIPT_UNCONFIRMED');
   return {kind,successful:receipt.successful,landIds:receipt.landIds};
  }
 });
 router.all('/farm/v2/friends/:targetId/operation-preview',async(req,res)=>{
  const headers=new Headers();
  for(const name of ['origin','authorization','x-launch-token','x-request-id','content-type']){
   const value=req.get(name);if(value!==undefined)headers.set(name,value);
  }
  const response=await handler({
   url:req.originalUrl,receivedHost:req.get('host'),method:req.method,headers,
   async body(){return JSON.stringify(req.body??null);}
  });
  response.headers.forEach((v,k)=>res.setHeader(k,v));
  res.status(response.status).send(Buffer.from(await response.arrayBuffer()));
 });
 return router;
}
