import pg from "pg";
const branch="xiaowei/farm-v2-oh-fixed664-native-read-preview-20261217";
const hostname="ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
export function fixed664ReadPoolConfig(env: NodeJS.ProcessEnv): pg.PoolConfig | null {
  if(env.VERCEL_ENV!=="preview"||env.VERCEL_TARGET_ENV!=="fixed664-qa"||env.VERCEL_PROJECT_ID!=="prj_yHLoOaazys2QKouxgRwWox4czYRy"||
     env.VERCEL_GIT_COMMIT_REF!==branch||env.FARM_V2_TERRACE_FIXED_PREVIEW_ENABLED!=="1"||
     env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED==="1")return null;
  try {
    const u=new URL(env.FARM_V2_FIXED664_READ_DATABASE_URL??"");
    if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!==hostname||
       u.pathname!=="/neondb"||u.username!=="farm_terrace_664_preview_20261217"||!u.password||
       (u.port&&u.port!=="5432")||u.hash||u.searchParams.getAll("sslmode").length!==1||
       !["require","verify-full"].includes(u.searchParams.get("sslmode")??"")||
       [...u.searchParams.keys()].some(k=>k!=="sslmode"))return null;
    u.search="";
    return {connectionString:u.href,ssl:{rejectUnauthorized:true},max:1,connectionTimeoutMillis:4000,
      idleTimeoutMillis:4000,query_timeout:6000,
      options:"-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=1200"};
  }catch{return null;}
}
export function createFixed664PreviewReadPool(env: NodeJS.ProcessEnv) {
  const cfg=fixed664ReadPoolConfig(env);
  if(!cfg)return null;
  const p=new pg.Pool(cfg);
  p.on("error",()=>{});
  return p;
}