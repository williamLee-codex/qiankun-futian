import {randomBytes} from "node:crypto";
import {fixtureRuntime} from "../../../lib/preview-fixture-gate.mjs";
import {createHandler as launch} from "../../apps/qiankun-futian/launch.mjs";

const origin="https://jfedyxmfnhghwvszsycg.supabase.co";
const email="farm-v2-e2e-20261216@example.test";
const tag="qiankun-farm-v2-preview-e2e";
export default async function handler(req,res) {
 res.setHeader("Cache-Control","private, no-store");
 const e=fixtureRuntime(req,process.env);
 if(!e)return res.status(404).json({error:"NOT_FOUND"});
 if(req.body!==undefined&&(!req.body||Array.isArray(req.body)||typeof req.body!=="object"||Object.keys(req.body).length))
  return res.status(400).json({error:"INVALID_FIXTURE_REQUEST"});
 const id=e.FARM_V2_TEST_ACTOR_ID;
 const srv=e.SUPABASE_SERVICE_ROLE_KEY,pub=e.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY;
 if(typeof srv!=="string"||!srv||srv===pub||!/^sb_publishable_/.test(pub??""))return res.status(503).json({error:"FIXTURE_DISABLED"});
 async function call(path,{method="GET",admin=true,data,access}={}) {
  const key=admin?srv:pub;
  const headers={apikey:key,accept:"application/json","content-type":"application/json"};
  if(admin&&!srv.startsWith("sb_secret_"))headers.authorization="Bearer "+srv;
  if(access)headers.authorization="Bearer "+access;
  return fetch(origin+"/auth/v1/"+path,{method,headers,body:data?JSON.stringify(data):undefined,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000)});
 }
 let access;
 try {
  const record=await call("admin/users/"+id);
  if(!record.ok)throw Error("test actor missing");
  const a=await record.json();
  const fixed=e.FARM_V2_FIXED664_SCOPE==="1";
  const matched=fixed?(/^farm-preview-fixed664-[a-f0-9]{24}@example\.invalid$/.test(a.email??"")&&a.app_metadata?.farm_preview_audience==="oh-fixed664-acceptance-20261217"&&a.app_metadata?.synthetic_preview===true&&a.role==="authenticated"):(a.email===email&&a.app_metadata?.farm_preview_fixture===tag);
  if(a.id!==id||!matched||typeof a.email_confirmed_at!=="string")
   throw Error("invalid test actor");
  const password=randomBytes(32).toString("base64url")+"Aa7!";
  const changed=await call("admin/users/"+id,{method:"PUT",data:{password}});
  if(!changed.ok)throw Error("test secret reset failed");
  const login=await call("token?grant_type=password",{admin:false,method:"POST",data:{email:a.email,password}});
  if(!login.ok)throw Error("test actor sign-in failed");
  const b=await login.json();
  if(b.user?.id!==id||typeof b.access_token!=="string")throw Error("wrong test actor");
  access=b.access_token;
  let response;
  await launch(e)({method:"POST",body:{},headers:{"x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET,authorization:"Bearer "+access}},
    {setHeader(){},status(code){return {json(value){response={code,value};}}}});
  if(response?.code!==200||typeof response?.value?.launchToken!=="string")throw Error("QA launch failed");
  const logout=await call("logout?scope=global",{admin:false,method:"POST",access});
  if(!logout.ok)throw Error("QA provider sign-out failed");
  access=undefined;
  return res.status(200).json({launchToken:response.value.launchToken});
 }catch{
  if(access)await call("logout?scope=global",{admin:false,method:"POST",access}).catch(()=>{});
  return res.status(503).json({error:"FIXTURE_LAUNCH_UNAVAILABLE"});
 }
}
