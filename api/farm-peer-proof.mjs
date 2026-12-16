import {getVercelOidcToken} from "@vercel/oidc";
const origin="https://farm-v2-test-core-20261216-d46usq155-williamlee-codexs-projects.vercel.app";
const caller="prj_yHLoOaazys2QKouxgRwWox4czYRy";
const e=process.env;
export default async function handler(req,res) {
 res.setHeader("Cache-Control","private, no-store");
 if(e.VERCEL_ENV!=="preview"||e.VERCEL_GIT_COMMIT_REF!=="xiaowei/farm-v2-preview-peer-proof-20261216"||e.VERCEL_PROJECT_ID!==caller||e.FARM_V2_ENTRY_ENABLED!=="0")
  return res.status(404).json({status:"disabled"});
 if(req.method!=="GET")return res.status(405).json({status:"not_allowed"});
 try {
  const token=await getVercelOidcToken();
  const c=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString("utf8"));
  if(c.project_id!==caller||c.environment!=="preview"||c.owner!=="williamlee-codexs-projects"||c.exp<=Date.now()/1000)
   return res.status(503).json({status:"wrong_caller"});
  const hit=(oidc)=>fetch(origin+"/api/replit/farm-v2/session",{method:"POST",headers:{"content-type":"application/json",...(oidc?{"x-vercel-trusted-oidc-idp-token":oidc}:{})},body:"{}",redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(7000)});
  const [guest,peer]=await Promise.all([hit(null),hit(token)]);
  const kind=peer.headers.get("x-vercel-error")??"";
  const data=peer.headers.get("content-type")?.includes("application/json")?await peer.json():null;
  const safeCode=/^TRUSTED_SOURCES_[A-Z_]{3,45}$/;
  const raw=String(data?.error?.code??data?.code??kind);
  const reason=safeCode.test(raw)?raw:null;
  const closed=peer.status===503&&data?.error==="FARM_V2_ENTRY_DISABLED";
  const ok=[302,303,307,401,403].includes(guest.status)&&closed;
  return res.status(ok?200:503).json({status:ok?"pass":"not_ready",guest:guest.status,peer:peer.status,entryClosed:closed,reason});
 }catch{return res.status(503).json({status:"probe_unavailable"});}
}
