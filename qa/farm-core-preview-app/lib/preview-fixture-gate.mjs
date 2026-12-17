import { timingSafeEqual } from "node:crypto";

const PROJECT="prj_0hL06cdlv0cUn60xaEjjWDinuEw0";
const BRANCH="xiaowei/farm-v2-core-paid-authority-20261216";
const OH_BRANCH="xiaowei/farm-v2-oh-fixed664-custom-core-20261217";
const OH_DEADLINE="2026-12-17T06:58:32.324Z";
const ORIGIN="https://jfedyxmfnhghwvszsycg.supabase.co";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
const MAX_WINDOW=30*60*1000;

export function fixtureRuntime(req,env,now=Date.now()) {
 const deadline=Date.parse(env.VERCEL_GIT_COMMIT_REF===OH_BRANCH?OH_DEADLINE:env.FARM_V2_QA_UNTIL??"");
 const presented=req.headers?.["x-farm-v2-shared-secret"];
 const expected=env.FARM_V2_BRIDGE_SHARED_SECRET;
 if(env.VERCEL_GIT_COMMIT_REF===OH_BRANCH&&env.VERCEL_TARGET_ENV!=="fixed664-qa")return null;
 if(req.method!=="POST"||env.VERCEL_ENV!=="preview"||env.VERCEL_PROJECT_ID!==PROJECT||
   ![BRANCH,OH_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)||env.FARM_V2_ENTRY_ENABLED!=="0"||
   ![ORIGIN,ORIGIN+"/"].includes(env.SUPABASE_URL)||!UUID.test(env.FARM_V2_TEST_ACTOR_ID??"")||
   !Number.isFinite(deadline)||deadline<=now||deadline-now>(env.VERCEL_GIT_COMMIT_REF===OH_BRANCH?110*60*1000:MAX_WINDOW)||
   typeof presented!=="string"||typeof expected!=="string"||!HEX.test(presented)||!HEX.test(expected)||
   req.headers?.["x-replit-shared-secret"]!==undefined||
   !timingSafeEqual(Buffer.from(presented,"hex"),Buffer.from(expected,"hex"))) return null;
 // This copy lives only for the authenticated QA request. Process-wide entry stays closed.
 return {...env,FARM_V2_ENTRY_ENABLED:"1",FARM_V2_FIXED664_SCOPE:env.VERCEL_GIT_COMMIT_REF===OH_BRANCH?"1":"0",FARM_V2_TEST_ACTOR_ID:env.VERCEL_GIT_COMMIT_REF===OH_BRANCH?"27c600af-0d47-402f-bcb8-ad34679a2acc":env.FARM_V2_TEST_ACTOR_ID,FARM_V2_OH_RUNTIME_BOUND:env.VERCEL_GIT_COMMIT_REF===OH_BRANCH?"1":"0"};
}
export function bindFixtureGate(factory) {
 const fallback=factory(process.env);
 return (req,res)=>{
  const qa=fixtureRuntime(req,process.env);
  return qa?factory(qa)(req,res):fallback(req,res);
 };
}
