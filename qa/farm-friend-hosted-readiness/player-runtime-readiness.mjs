/**
 * Candidate-only wiring contract for the player-facing lane; not a mounted route,
 * DB owner provider, or source of actor identity. No fallback to a global pool.
 */
const profile="fixed664-qa",app="qiankun-futian",farmDb="farm_v2_acceptance_20261217",
 farmProject="prj_yHLoOaazys2QKouxgRwWox4czYRy", coreProject="prj_0hL06cdlv0cUn60xaEjjWDinuEw0",
 authRef="jfedyxmfnhghwvszsycg";
const rejected=new Set(["27c600af-0d47-402f-bcb8-ad34679a2acc","8d4355a2-dd91-4392-b1f8-12b9ec52d4fc"]);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const build=/^[a-f0-9]{40}$/, deploy=/^dpl_[A-Za-z0-9]{20,40}$/, session=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const origin=x=>typeof x==="string"&&/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(x)&&!/(gwim8ol3j|r4kvz0i8s)/.test(x);
const same=x=>["marker","farmOrigin","coreOrigin","farmProject","coreProject","farmDeployment","coreDeployment","farmSource","coreSource","profile"].every(k=>x?.a?.[k]===x?.b?.[k]);
const clear=(x,now)=>Number.isSafeInteger(x?.expiresAt)&&now<x.expiresAt&&x.expiresAt-now<=7200000;
const failure=reason=>Object.freeze({ready:false,reason});
export const scopedFarmRuntimeCatalogSql=`
 select pg_catalog.current_database()='farm_v2_acceptance_20261217'
 and current_user=session_user and current_user::text=$1 and current_user<>'neondb_owner'
 and pg_catalog.current_setting('server_version_num')::int/10000=18
 and (select count(*) from pg_catalog.pg_settings where context='postmaster' and source='configuration file'
     and ((name='neon.project_id' and setting='cool-heart-51218275') or
          (name='neon.branch_id' and setting='br-billowing-star-bi0jjh9p')))=2
 and not (select rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls
          from pg_catalog.pg_roles where rolname=current_user)
 and exists (select from pg_catalog.pg_database d where datname=pg_catalog.current_database()
          and not pg_catalog.pg_has_role(current_user,d.datdba,'MEMBER'))
 and not pg_catalog.pg_has_role(current_user,'pg_read_all_data','MEMBER')
 and not pg_catalog.pg_has_role(current_user,'pg_write_all_data','MEMBER')
 and not pg_catalog.pg_has_role(current_user,'pg_execute_server_program','MEMBER')
 and pg_catalog.has_function_privilege(current_user,
       pg_catalog.to_regprocedure('public.farm_v2_friend_batch_candidate_native_target_v1()'), 'EXECUTE')
 and pg_catalog.has_function_privilege(current_user,
       pg_catalog.to_regprocedure('public.farm_v2_friend_batch_lock_pair_candidate_v1(uuid,text,text,uuid,uuid,uuid,text,text,bigint,uuid,uuid,bigint)'), 'EXECUTE')
 and not pg_catalog.has_function_privilege(current_user,
       pg_catalog.to_regprocedure('public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)'), 'EXECUTE')
 as runtime_ready`;
/** Requires platform-provided scoped caps, never accepts browser body identity.
 * The exact existing 3b333386 ambient-native binder cannot satisfy this contract.
 * Hook this only after a candidate-pool-native implementation exists.
 */
export function makeFarmFriendHostedReadiness(d){
 return async function verify(request,input){
  try{
   const n=d.now(), b=await d.readPinnedScope();
   if(!b||b.profile!==profile||b.appId!==app||b.farmProject!==farmProject||b.coreProject!==coreProject||
      ![b.farmSource,b.coreSource].every(x=>build.test(x??""))||![b.farmDeployment,b.coreDeployment].every(x=>deploy.test(x??""))||
      b.farmDeployment===b.coreDeployment||!uuid.test(b.marker??"")||!origin(b.farmOrigin)||!origin(b.coreOrigin)||
      b.farmOrigin===b.coreOrigin||!clear(b,n)||b.authRef!==authRef) return failure("IMMUTABLE_SCOPE");
   const runtime=await d.readTrustedRuntimeAttestation();
   if(runtime?.deployment!==b.farmDeployment||runtime?.source!==b.farmSource||runtime?.project!==farmProject||
      runtime?.environment!=="preview"||runtime?.target!==profile||runtime?.origin!==b.farmOrigin) return failure("LOCAL_RUNTIME_PROVENANCE");
   const url=new URL(request.url);
   if(request.signal.aborted||url.origin!==b.farmOrigin||url.search||url.hash||
      !["POST","GET"].includes(request.method)||!uuid.test(input?.requestId??"")||!["BORROW","ASSIST"].includes(input?.kind)||
      url.pathname!=="/api/farm/v2/friends/"+(input.kind==="ASSIST"?"assist":"borrow")+"-all-proof"||
      !session.test(input?.launchToken??"")||request.headers.get("authorization")!=="Bearer "+input.launchToken||
      request.headers.has("x-launch-token"))return failure("INVALID_CALL");
   const db=d.candidatePool, denyPools=d.ambientPools;
   if(!db||typeof db.query!=="function"||typeof db.connect!=="function"||!Array.isArray(denyPools)||
      denyPools.length<2||denyPools.some(p=>!p||p===db)||!d.nativeEngine||
      d.nativeEngine.pool!==db||d.nativeEngine.authorityPool!==db||d.journalProvider?.pool!==db||
      d.nativeEngine.withHeldChild!==d.runHeldChild||typeof d.runHeldChild!=="function"||
      typeof d.journalProvider.openVerifiedBinding!=="function"||typeof d.verifyPairedCoreService!=="function"||
      typeof d.verifyActiveLaunch!=="function"||typeof d.verifyRemoteOwnerBridge!=="function"||
      typeof b.dbRole!=="string"||!/^farm_v2_qa_[a-z0-9_]{2,36}$/.test(b.dbRole))return failure("ISOLATED_NATIVE_WIRING");
   const q=await db.query(scopedFarmRuntimeCatalogSql,[b.dbRole]);
   if(q?.rows?.length!==1||q.rows[0].runtime_ready!==true)return failure("ISOLATED_NATIVE_ROLE");
   const who=await d.verifyActiveLaunch(request,input.launchToken,{ref:authRef,appId:app});
   if(!who||who.appId!==app||who.issuerRef!==authRef||who.active!==true||!uuid.test(who.actorId??"")||rejected.has(who.actorId)||
      !clear(who,d.now())||!Array.isArray(b.qaActors)||!b.qaActors.includes(who.actorId))return failure("ACTIVE_DEDICATED_LAUNCH");
   const peer=await d.verifyPairedCoreService(Object.freeze({...b,actorId:who.actorId}),request.signal);
   if(!peer||!same({a:peer,b})||peer.actorId!==who.actorId||peer.appId!==app||
      peer.trustedNamedService!==true||!clear(peer,d.now()))return failure("SIGNED_PEER_PROVENANCE");
   if(!await d.verifyRemoteOwnerBridge(b))return failure("SCOPED_VERIFIER_AUTHORITY");
   const binding=await d.journalProvider.openVerifiedBinding(Object.freeze({
    actorId:who.actorId,requestId:input.requestId,kind:input.kind,scope:b,
   }));
   if(!binding||binding.pool!==db||binding.actorId!==who.actorId||binding.requestId!==input.requestId||
      binding.kind!==input.kind||!same({a:binding.scope,b})||typeof binding.journal?.read!=="function"||
      typeof binding.journal?.putPlan!=="function"||typeof binding.journal?.checkpoint!=="function"||typeof binding.journal?.seal!=="function"||typeof binding.withBatchLock!=="function"||
      request.signal.aborted||!clear(b,d.now())||!clear(who,d.now())||!clear(peer,d.now()))return failure("DURABLE_JOURNAL_BOUNDARY");
   // No launch token, secret, or credentials in diagnostics or response.
   return Object.freeze({ready:true,actorId:who.actorId,scope:b,binding});
  }catch{return failure("AUTHORITY_UNAVAILABLE");}
 };
}
