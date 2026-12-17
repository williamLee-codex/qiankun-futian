// Paired preview only. Not referenced by the released Portal or Farm build.
const farmProject='prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL';
const directNeon=/^ep-[a-z0-9]+(?:-[a-z0-9]+)*(?:\.c-[0-9]+)?\.[a-z0-9-]+\.aws\.neon\.tech$/;
const previewCore=/^(?:qiankun-futian-main|yuceluopan-main)-[a-z0-9]{7,20}-williamlee-codexs-projects\.vercel\.app$/;
const pairedPath=/^\/api\/farm-backend\/farm\/v2\/friends\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/operation-preview$/;

export function sameAuthorizedPreviewPool(env,pin,poolOptions) {
 if(!pin||!poolOptions||env.VERCEL_ENV!=='preview'||env.VERCEL_PROJECT_ID!==farmProject||
    pin.dbName!=='neondb'||pin.dbName!==env.FARM_V2_PREVIEW_DB_NAME||
    pin.dbHost!==env.FARM_V2_PREVIEW_DB_HOST||!directNeon.test(pin.dbHost??'')||
    pin.dbHost.split('.')[0].endsWith('-pooler'))return false;
 try {
  const url=new URL(env.DATABASE_URL);
  if(!['postgresql:','postgres:'].includes(url.protocol)||url.hostname!==pin.dbHost||
     url.pathname!=='/'+pin.dbName||url.username!=='farm_v2_runtime'||!url.password||
     (url.port&&url.port!=='5432')||url.hash||
     [...url.searchParams.keys()].some(k=>!['sslmode','channel_binding'].includes(k)))return false;
  const mode=url.searchParams.getAll('sslmode'), cb=url.searchParams.getAll('channel_binding');
  if(mode.length!==1||!['require','verify-full'].includes(mode[0])||cb.length>1||(cb.length===1&&cb[0]!=='require'))return false;
  url.search='';
  return poolOptions.connectionString===url.toString()&&poolOptions.ssl?.rejectUnauthorized===true&&
    (poolOptions.enableChannelBinding===true)===(cb[0]==='require');
 }catch{return false;}
}

export function previewOperationOrigin(env,pin,request,now){
 if(!pin||!request||!Number.isSafeInteger(now)||!Number.isSafeInteger(pin.expires)||
    now>=pin.expires||pin.expires-now>30*60_000||env.VERCEL_ENV!=='preview'||env.FARM_V2_FRIEND_HOSTED_PREVIEW!=='1'||
    !/^prj_[a-zA-Z0-9]{12,40}$/.test(pin.coreProject??'')||pin.coreProject===farmProject||
    !/^dpl_[a-zA-Z0-9]{20,40}$/.test(pin.coreDeployment??'')||
    env.VERCEL_PROJECT_ID!==pin.coreProject||env.VERCEL_DEPLOYMENT_ID!==pin.coreDeployment||
    !previewCore.test(pin.coreHost??'')||env.VERCEL_URL!==pin.coreHost||request.method!=='POST')return null;
 try{
  const a=new URL(request.url),origin='https://'+pin.coreHost;
  if(a.origin!==origin||a.username||a.password||a.search||a.hash||
     !pairedPath.test(a.pathname)||request.headers.get('origin')!==origin)return null;
  return origin;
 }catch{return null;}
}
