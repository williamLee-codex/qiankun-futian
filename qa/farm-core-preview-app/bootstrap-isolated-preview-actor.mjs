// One dedicated non-human test account. No invite, no credential output, no real-player data.
import {randomBytes} from "node:crypto";
const origin="https://jfedyxmfnhghwvszsycg.supabase.co";
const email="farm-v2-e2e-20261216@example.test";
const marker="qiankun-farm-v2-preview-e2e";
const e=process.env;
async function run() {
 const k=e.SUPABASE_SERVICE_ROLE_KEY;
 if (e.VERCEL_ENV!=="preview"||e.VERCEL_GIT_COMMIT_REF!=="xiaowei/farm-v2-core-paid-authority-20261216"||
    (e.VERCEL_PROJECT_ID&&e.VERCEL_PROJECT_ID!=="prj_0hL06cdlv0cUn60xaEjjWDinuEw0")||
    e.FARM_V2_ENTRY_ENABLED!=="0"||![origin,origin+"/"].includes(e.SUPABASE_URL)||
    typeof k!=="string"||!k||k===e.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY)
  return "GUARD_CLOSED";
 const headers={apikey:k,"content-type":"application/json"};
 if(!k.startsWith("sb_secret_"))headers.authorization="Bearer "+k;
 const r=await fetch(origin+"/auth/v1/admin/users",{method:"POST",headers,
   body:JSON.stringify({email,password:randomBytes(32).toString("base64url")+"Aa7!",email_confirm:true,
      app_metadata:{farm_preview_fixture:marker}}),redirect:"error",signal:AbortSignal.timeout(6500)});
 if(!r.ok)return "HTTP_"+r.status;
 const m=await r.json();
 if(m.email!==email||m.app_metadata?.farm_preview_fixture!==marker||typeof m.email_confirmed_at!=="string"||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(m.id??""))return "IDENTITY_MISMATCH";
 return "CREATED";
}
let result;
try{result=await run();}catch{result="REQUEST_FAILED";}
console.log("FARM_E2E_ACTOR_BOOTSTRAP "+result);
if(result!=="CREATED")process.exitCode=1;
