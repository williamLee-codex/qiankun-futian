import {makeClosedTerraceFarmProvider} from "./farm-v2-terrace-random-provider.candidate.mjs";
import {makeTerraceRandomReceiptSigner,makeTerraceRandomReceiptVerifier} from "./farm-v2-terrace-random-receipt-signature.mjs";

const response=(status,body)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
const closed=()=>response(404,{error:"TERRACE_RANDOM_PROVIDER_CLOSED"});
const fields=["operationId","actorId","captainId","teamId","week","captainSeatedAt","requestId"];
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function makeTerraceRandomFarmHttp({enabled,authorizePeer,withNativeTransaction,readReservation,pins,privateKey,publicKey,peerPublicKey}={}){
 let verify,sign;
 try {
  verify=makeTerraceRandomReceiptVerifier({side:"farm",pins,publicKey:peerPublicKey});
  sign=makeTerraceRandomReceiptSigner({side:"farm",pins,privateKey,publicKey});
 } catch {return closed}
 const peer=pins.peers.core;
 const consume=makeClosedTerraceFarmProvider({enabled,readVerifiedCoreReceipt:verify,withNativeTransaction});
 return async (request,intent)=>{
  if(enabled?.()!==true||typeof authorizePeer!=="function"||typeof readReservation!=="function"||
     typeof withNativeTransaction!=="function"||request.method!=="POST"||!["admit","refuse","release"].includes(intent))return closed();
  try {
   if(await authorizePeer(request)!==peer)return closed();
   const raw=await request.text();
   if(raw.length>4600)return closed();
   const envelope=JSON.parse(raw);
   const incoming=verify(envelope);
   if(!incoming)return closed();
   const scope=Object.fromEntries(fields.map(k=>[k,incoming[k]]));
   const reservation=await readReservation(scope.operationId);
   if(!reservation||!uuid.test(reservation.attemptId??"")||!fields.every(k=>scope[k]===reservation[k]))return closed();
   const result=await consume({...scope,attemptId:reservation.attemptId},intent,envelope);
   if(!result||result.operationId!==scope.operationId)return response(409,{status:"unconfirmed"});
   if(intent==="release"&&result.status==="released")return response(200,{status:"released"});
   const action=result.status==="joined"?"admitted":result.status==="refused"?"refused":null;
   if(!action)return response(409,{status:"unconfirmed"});
   return response(200,sign({...scope,action,receipt:result.receipt,coreReceipt:incoming.receipt}));
  } catch {return response(503,{status:"unconfirmed"})}
 };
}
