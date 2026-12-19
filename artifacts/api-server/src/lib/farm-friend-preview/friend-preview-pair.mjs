import {isVerifiedCoreProof} from './signed-assertion.mjs';
// Candidate guard for *new protected Preview formation only*. Never registered by
// a default server or production router. Caller supplies a sealed server manifest,
// an independently verified provider proof, and a committed scoped DB probe.
const FARM_PROJECT='prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL';
const FARM_HOST=/^qiankun-farm-v2(?:-api)?-[a-z0-9]{7,20}-williamlee-codexs-projects\.vercel\.app$/;
const CORE_HOST=/^(?:qiankun-futian-main|yuceluopan-main)-[a-z0-9]{7,20}-williamlee-codexs-projects\.vercel\.app$/;
const DEPLOY=/^dpl_[a-zA-Z0-9]{20,40}$/;
const PROJECT=/^prj_[a-zA-Z0-9]{12,40}$/;
const MARK=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const DIRECT=/^ep-[a-z0-9]+(?:-[a-z0-9]+)*(?:\.c-[0-9]+)?\.[a-z0-9-]+\.aws\.neon\.tech$/;
const safeTime=v=>Number.isSafeInteger(v)&&v>0;
export function friendPreviewPair(env,pin,incomingHost,now) {
 if(!pin||!safeTime(now)||!safeTime(pin.expires)||now>=pin.expires||pin.expires-now>30*60_000||
    env.VERCEL_ENV!=='preview'||env.VERCEL_PROJECT_ID!==FARM_PROJECT||env.FARM_V2_FRIEND_HOSTED_PREVIEW!=='1'||
    !DEPLOY.test(pin.farmDeployment??'')||!DEPLOY.test(pin.coreDeployment??'')||pin.farmDeployment===pin.coreDeployment||
    env.VERCEL_DEPLOYMENT_ID!==pin.farmDeployment||!PROJECT.test(pin.coreProject??'')||pin.coreProject===FARM_PROJECT||
    env.FARM_FRIEND_CORE_PROJECT_ID!==pin.coreProject||!MARK.test(pin.marker??'')||
    !FARM_HOST.test(pin.farmHost??'')||!CORE_HOST.test(pin.coreHost??'')||pin.coreHost===pin.farmHost||
    incomingHost!==pin.farmHost||env.VERCEL_URL!==pin.farmHost||
    env.PLATFORM_BASE_URL!=='https://'+pin.coreHost||
    pin.dbName!=='neondb'||env.FARM_V2_PREVIEW_DB_NAME!==pin.dbName||
    !DIRECT.test(pin.dbHost??'')||pin.dbHost.split('.')[0].endsWith('-pooler')||env.FARM_V2_PREVIEW_DB_HOST!==pin.dbHost)return null;
 let ds;
 try { ds=new URL(env.DATABASE_URL); }catch {return null;}
 if(!['postgresql:','postgres:'].includes(ds.protocol)||ds.username!=='farm_v2_runtime'||!ds.password||
    ds.hostname!==pin.dbHost||ds.pathname!=='/neondb'||(ds.port&&ds.port!=='5432')||ds.hash||
    ds.searchParams.getAll('sslmode').length!==1||!['require','verify-full'].includes(ds.searchParams.get('sslmode'))||
    ds.searchParams.getAll('channel_binding').length>1||
    (ds.searchParams.has('channel_binding')&&ds.searchParams.get('channel_binding')!=='require')||
    [...ds.searchParams.keys()].some(k=>!['sslmode','channel_binding'].includes(k))) return null;
 const {marker,expires,farmHost,coreHost,farmDeployment,coreDeployment,coreProject,dbName,dbHost}=pin;
 return Object.freeze({marker,expires,farmHost,farmDeployment,coreDeployment,coreProject,dbName,dbHost,coreOrigin:'https://'+coreHost});
}
export function leaseApproval(scope,db,verifiedAuthority,now) {
 if(!scope||!db||!isVerifiedCoreProof(verifiedAuthority)||!safeTime(now)||now>=scope.expires)return false;
 // Accept only the object returned by signature verification. A plain
 // object with verified:true (even with identical fields) cannot be used.
 return Boolean(db.isSyntheticOnly===true&&db.dbName===scope.dbName&&db.marker===scope.marker&&
  db.farmDeployment===scope.farmDeployment&&db.validUntil===scope.expires&&
  verifiedAuthority.verified===true&&verifiedAuthority.aud===scope.farmHost&&
  verifiedAuthority.marker===scope.marker&&verifiedAuthority.coreProject===scope.coreProject&&
  verifiedAuthority.farmDeployment===scope.farmDeployment&&verifiedAuthority.coreDeployment===scope.coreDeployment&&
  safeTime(verifiedAuthority.expires)&&now<verifiedAuthority.expires&&verifiedAuthority.expires<=scope.expires&&
  verifiedAuthority.expires-now<=90_000);
}
