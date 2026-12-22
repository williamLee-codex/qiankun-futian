const sha=/^[a-f0-9]{40}$/;
const dpl=/^dpl_[A-Za-z0-9]{20,40}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hosted=/^[a-z0-9-]+\.vercel\.app$/;
const excluded=new Set(["27c600af-0d47-402f-bcb8-ad34679a2acc","8d4355a2-dd91-4392-b1f8-12b9ec52d4fc"]);

export async function readHostedFarmFriendScope(pool,env,now=Date.now){
 const host=env.VERCEL_URL, deployment=env.VERCEL_DEPLOYMENT_ID, source=env.VERCEL_GIT_COMMIT_SHA;
 if(env.VERCEL_ENV!=="preview"||env.VERCEL_TARGET_ENV!=="fixed664-qa"||
    env.VERCEL_PROJECT_ID!=="prj_yHLoOaazys2QKouxgRwWox4czYRy"||
    env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1!=="1"||
    env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1!=="0"||env.FARM_V2_FRIEND_BATCH_OPERATOR_V1!=="0"||
    env.FARM_V2_FRIEND_HOSTED_PREVIEW!=="0"||!hosted.test(host??"")||!dpl.test(deployment??"")||
    !sha.test(source??"")||pool?.options?.user!=="farm_v2_qa_friend_runtime"||
    pool.options.database!=="farm_friend_trade_qa")return null;
 try{
  const {rows}=await pool.query("select farm_v2_friend_candidate_journal_v1.read_candidate_scope($1::text,$2::text,$3::text) as scope",[host,deployment,source]);
  const s=rows.length===1?rows[0].scope:null;
  const t=now();
  if(!s||s.profile!=="fixed664-qa"||s.farmHost!==host||s.farmDeployment!==deployment||s.farmSource!==source||
     typeof s.coreHost!=="string"||!hosted.test(s.coreHost)||s.coreHost===host||/(gwim8ol3j|r4kvz0i8s)/.test(s.coreHost)||
     !dpl.test(s.coreDeployment??"")||s.coreDeployment===deployment||!sha.test(s.coreSource??"")||
     !uuid.test(s.marker??"")||!/^[a-f0-9]{64}$/.test(s.keyId??"")||
     !Number.isSafeInteger(t)||!Number.isSafeInteger(s.expiresAt)||s.expiresAt<=t||s.expiresAt-t>(env.FARM_FRIEND_QA_RELEASE_PROOF_V1==="1"?1800000:7200000)||
     !Array.isArray(s.qaActors)||s.qaActors.length<1||s.qaActors.length>64||new Set(s.qaActors).size!==s.qaActors.length||
     s.qaActors.some(x=>typeof x!=="string"||!uuid.test(x)||excluded.has(x)))return null;
  return Object.freeze({profile:s.profile,marker:s.marker,farmHost:host,coreHost:s.coreHost,
   farmOrigin:"https://"+host,coreOrigin:"https://"+s.coreHost,farmDeployment:deployment,coreDeployment:s.coreDeployment,
   farmSource:source,coreSource:s.coreSource,expiresAt:s.expiresAt,qaActors:Object.freeze([...s.qaActors]),keyId:s.keyId});
 }catch{return null;}
}
