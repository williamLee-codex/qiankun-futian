import {createHash,createPrivateKey,createPublicKey} from "node:crypto";
import {createDedicatedFarmFriendQaConnection,pool} from "@workspace/db";
import {farmAuthorityPool} from "./farm-v2-authority";
import {createCandidateFriendDatabase} from "./farm-v2-friend-candidate-db";
import {composeNativeCandidatePlayerBatch} from "./farm-v2-friend-player-batch-native";
import {makeCandidateFriendLaunchVerifier} from "./farm-v2-friend-candidate-launch";
import {makeFarmScopedCandidateJournal} from "./farm-v2-friend-scoped-journal.mjs";
import {makeFarmScopedPeerProof} from "./farm-v2-friend-peer-proof.mjs";
import {readHostedFarmFriendScope} from "./farm-v2-friend-qa-scope.mjs";
import {makeFarmQaPeerTransport} from "./farm-v2-friend-qa-peer-transport";
import {verifyScopedFarmFriendRuntime,verifyScopedFarmFriendReleaseRuntime} from "./farm-v2-friend-runtime-catalog.mjs";

const coreProject="prj_0hL06cdlv0cUn60xaEjjWDinuEw0", issuerRef="jfedyxmfnhghwvszsycg";
type Scope=NonNullable<Awaited<ReturnType<typeof readHostedFarmFriendScope>>>;
const closed=()=>Error("FARM_FRIEND_CANDIDATE_CLOSED");
function decode(value:string|undefined){
 if(!value||value.length>256||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw closed();
 const binary=Buffer.from(value,"base64");
 if(binary.toString("base64")!==value)throw closed();
 return binary;
}
function same(a:Scope,b:Scope|null){
 return b&&a.marker===b.marker&&a.expiresAt===b.expiresAt&&a.keyId===b.keyId&&
  a.coreHost===b.coreHost&&a.coreDeployment===b.coreDeployment&&a.coreSource===b.coreSource&&
  a.farmHost===b.farmHost&&a.farmDeployment===b.farmDeployment&&a.farmSource===b.farmSource&&
  a.qaActors.length===b.qaActors.length&&a.qaActors.every((x:string,i:number)=>x===b.qaActors[i]);
}

export function openHostedFarmFriendQaRuntime(){
 const releaseProof=process.env.FARM_FRIEND_QA_RELEASE_PROOF_V1==="1";
 const runtime=createDedicatedFarmFriendQaConnection("farm_v2_qa_friend_runtime");
 const verifier=createDedicatedFarmFriendQaConnection("farm_v2_qa_friend_verifier");
 if(!runtime||!verifier||!process.env.FARM_FRIEND_QA_PEER_SECRET)return null;
 const database=createCandidateFriendDatabase(runtime.pool,runtime.db,{ordinary:pool,authority:farmAuthorityPool});
 const read=()=>releaseProof===(process.env.FARM_FRIEND_QA_RELEASE_PROOF_V1==="1")?readHostedFarmFriendScope(runtime.pool,process.env):Promise.resolve(null);
 const readAttestedIdentityPin=async(signal:AbortSignal)=>{
  const p=await read();
  return p&&!signal.aborted?{origin:p.coreOrigin,project:coreProject,deployment:p.coreDeployment,source:p.coreSource,
   target:"fixed664-qa",issuerRef,expiresAt:p.expiresAt}:null;
 };
 const runner=composeNativeCandidatePlayerBatch({
  database,readAttestedIdentityPin,
  async verifySignedCandidateInvocation(req,launchToken,{requestId,kind}){
   const p=await read();
   if(!p||req.signal.aborted)return null;
   const checkPrivateScope=async()=>Boolean(!req.signal.aborted&&same(p,await read()));
   const scopedTransport=makeFarmQaPeerTransport({scope:p,env:()=>process.env,live:checkPrivateScope});
   const who=await makeCandidateFriendLaunchVerifier({scope:p,readAttestedIdentityPin,scopedTransport})(req,launchToken);
   if(!who)return null;
   const coreKey=createPublicKey({key:decode(process.env.FARM_FRIEND_QA_CORE_PUBLIC_KEY_B64),format:"der",type:"spki"});
   const coreFp=createHash("sha256").update(coreKey.export({type:"spki",format:"der"})).digest("hex");
   if(coreKey.asymmetricKeyType!=="ed25519"||coreFp!==p.keyId)return null;
   const prove=makeFarmScopedPeerProof({
    scope:p,key:coreKey,fingerprint:coreFp,launchToken,sharedSecret:process.env.FARM_FRIEND_QA_PEER_SECRET,
    sendPlatform:scopedTransport,checkScope:checkPrivateScope,
   });
   const proof=await prove({...p,actorId:who.actorId,requestId,kind},req.signal);
   if(!proof||!await checkPrivateScope())return null;
   let targets=new Map<string,{allowed:true;targetPaidCrystals:number}>();
   const roster={
    authenticate:async()=>({userId:who.actorId,appId:who.appId}),
    async readRoster(){
     const reply=await scopedTransport(new URL("/api/replit/farm-v2/friends/fixed664-qa/roster",p.coreOrigin),{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({launchToken}),signal:req.signal,
     });
     if(!reply.ok)throw closed();
     const data=await reply.json() as {ownerId?:unknown;friends?:Array<{id:string;access:{allowed:true;targetPaidCrystals:number}}>};
     if(data?.ownerId!==who.actorId||!Array.isArray(data.friends)||data.friends.length>63||
        data.friends.some(x=>!x||!p.qaActors.includes(x.id)||x.id===who.actorId||x.access?.allowed!==true)||
        new Set(data.friends.map(x=>x.id)).size!==data.friends.length)throw closed();
     targets=new Map(data.friends.map(x=>[x.id,x.access]));
     return {friends:data.friends.map(x=>({id:x.id}))};
    },
    async readTarget(id:string){return targets.get(id)??null;},
   };
   return {...p,actorId:who.actorId,appId:who.appId,sessionExpires:who.expiresAt,signedCoreProofExpires:proof.expiresAt,
    profile:"fixed664-qa",roster,scopedTransport,checkPrivateScope,releaseProof,
    lease:{marker:p.marker,farmDeployment:p.farmDeployment,coreDeployment:p.coreDeployment,expires:p.expiresAt},
    // The hosted adapter requires the journal's restricted hold and evidence;
    // there is no direct privileged fallback.
    verifyHeldGrant:async()=>null,readAndSignFarmEvidence:async()=>""};
  },
  async openBoundJournal(input){
   const scopedTransport=input.scope.scopedTransport;
   if(!scopedTransport)return null;
   const open=makeFarmScopedCandidateJournal({
    runtimePool:runtime.pool,verifierPool:verifier.pool,ambientPools:[pool,farmAuthorityPool],releaseProof,
    coreSecret:process.env.FARM_FRIEND_QA_PEER_SECRET,sendPlatform:scopedTransport,
    loadPinnedScope:read,
    verifyPoolBinding:async (candidate:typeof runtime.pool)=>candidate===runtime.pool&&await (releaseProof?verifyScopedFarmFriendReleaseRuntime(candidate):verifyScopedFarmFriendRuntime(candidate)),
    async attestVerifierConnection(c){
     const {rows}=await c.query(`select session_user=current_user and session_user='farm_v2_qa_friend_verifier'
       and pg_catalog.current_database()='farm_friend_trade_qa'
       and pg_catalog.current_setting('server_version_num')::integer/10000=18
       and (select count(*) from pg_catalog.pg_settings where context='postmaster' and source='configuration file'
        and ((name='neon.project_id' and setting='sweet-rain-50764830') or
             (name='neon.branch_id' and setting='br-red-pond-bidf0s14')))=2
       and exists(select from pg_catalog.pg_roles r where r.rolname=session_user and r.rolcanlogin
        and not(r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
        and not exists(select from pg_catalog.pg_auth_members m where m.member=r.oid)) as ok`);
     return rows.length===1&&rows[0].ok===true;
    },
    verifyActiveLaunch:async(req:Request,token:string)=>{
     const p=await read();
     return p?makeCandidateFriendLaunchVerifier({scope:p,scopedTransport,readAttestedIdentityPin})(req,token):null;
    },
    resolvePinnedKeys:async(p:Scope)=>{
     const key=createPublicKey({key:decode(process.env.FARM_FRIEND_QA_CORE_PUBLIC_KEY_B64),format:"der",type:"spki"});
     const farmSign=createPrivateKey({key:decode(process.env.FARM_FRIEND_QA_FARM_PRIVATE_KEY_B64),format:"der",type:"pkcs8"});
     const fingerprint=createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex");
     const farmFingerprint=createHash("sha256").update(createPublicKey(farmSign).export({type:"spki",format:"der"})).digest("hex");
     return fingerprint===p.keyId&&farmFingerprint!==fingerprint&&key.asymmetricKeyType==="ed25519"&&farmSign.asymmetricKeyType==="ed25519"?
       {pins:p,key,farmSign,fingerprint,farmFingerprint}:null;
    },
   });
   const journal=await open(input);
   return journal?.registerHeldChild&&journal.runAssetTransaction&&(releaseProof?journal.verifyReleaseHeldGrant:journal.verifyHeldGrant&&journal.recordCommittedEnd&&journal.readAndSignFarmEvidence)?journal:null;
  },
 });
 return runner;
}
