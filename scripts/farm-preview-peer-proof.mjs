// Sends a Vercel-issued Preview identity only to the pinned, protected Core deployment.
const origin="https://farm-v2-test-core-20261216-229gucqdb-williamlee-codexs-projects.vercel.app";
const caller="prj_yHLoOaazys2QKouxgRwWox4czYRy";
const branch="xiaowei/farm-v2-preview-peer-proof-20261216";
const team="williamlee-codexs-projects";
const e=process.env;
async function main() {
 if(e.VERCEL_ENV!=="preview"||e.VERCEL_GIT_COMMIT_REF!==branch||e.FARM_V2_ENTRY_ENABLED!=="0"||
    (e.VERCEL_PROJECT_ID && e.VERCEL_PROJECT_ID!==caller)) return "GUARD_CLOSED";
 const token=e.VERCEL_OIDC_TOKEN;
 if(!token || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return "OIDC_UNAVAILABLE";
 // Vercel's receiver validates the signature; this only prevents sending any wrong-scope token.
 const claims=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString("utf8"));
 if(claims.project_id!==caller || claims.environment!=="preview" || claims.owner!==team ||
   !["https://oidc.vercel.com","https://oidc.vercel.com/"+team].includes(claims.iss) ||
   claims.aud!=="https://vercel.com/"+team || !Number.isSafeInteger(claims.exp) || claims.exp<=Date.now()/1000) return "OIDC_SCOPE_MISMATCH";
 const request=(oidc)=>fetch(origin+"/api/replit/farm-v2/session",{
    method:"POST",headers:{"content-type":"application/json",...(oidc?{"x-vercel-trusted-oidc-idp-token":oidc}:{})},
    body:"{}",redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(9000)});
 const guest=await request(null), peer=await request(token);
 const data=peer.headers.get("content-type")?.includes("application/json") ? await peer.json() : null;
 const denied=[302,303,307,401,403].includes(guest.status);
 const reached=peer.status===503 && data?.error==="FARM_V2_ENTRY_DISABLED";
 const result=denied && reached ? "PASS" : denied && [302,303,307,401,403].includes(peer.status) ? "TRUST_NOT_ACCEPTED" : "UNEXPECTED";
 console.log("FARM_PREVIEW_PEER_HTTP guest="+guest.status+" peer="+peer.status+" entry_closed="+reached);
 return result;
}
let result;
try {result=await main();} catch {result="REQUEST_FAILED";}
console.log("FARM_PREVIEW_PEER "+result);
if(result!=="PASS") process.exitCode=1;
