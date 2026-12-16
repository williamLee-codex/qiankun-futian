import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createHandler} from "../api/replit/farm-v2/identity.mjs";
const env={VERCEL_ENV:"preview", VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",
 SUPABASE_URL:"https://jfedyxmfnhghwvszsycg.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"fake-only",
 FARM_V2_BRIDGE_SHARED_SECRET:"test-only",FARM_V2_ENTRY_ENABLED:"1"};
const fake= {userId:"00000000-0000-4000-8000-000000000001",appId:"qiankun-futian",expiresAt:"2090-01-01T00:00:00Z",unrelated:"do not return"};
const opaque="fvs1."+"a".repeat(43);
const auth={"x-farm-v2-shared-secret":"test-only"};
const req={method:"POST",headers:auth,body:{launchToken:opaque,farmV2:true}};
async function run(patch={},input=req,identity=fake,rows=[{id:"qiankun-futian",status:"available",launch_url:"https://preview.invalid/futian"}],failure=false) {
 let count=0,answer,body; const responseHeaders={};
 const res={setHeader(k,v){responseHeaders[k]=v},status(v){answer=v;return this},json(v){body=v}};
 await createHandler({...env,...patch},async(path,opts)=>{
  count++;
  assert.equal(new URL(path).origin,env.SUPABASE_URL);
  const key = patch.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY;
  assert.equal(opts.headers.apikey,key);
  assert.equal(opts.headers.authorization,key.startsWith("sb_secret_")?undefined:"Bearer "+key);
  assert.equal(opts.redirect,"error");
  if (path.endsWith("farm_v2_use_session")) {
   assert.equal(opts.method,"POST");
   assert.deepEqual(JSON.parse(opts.body),{p_token_hash:createHash("sha256").update(opaque).digest("hex"),p_revoke:false});
   if(failure) return Response.json({error:"database details must not leak"},{status:500});
   return Response.json(identity);
  }
  assert.equal(opts.method,"GET");assert.match(path,/id=eq.qiankun-futian&status=eq.available/);
  return Response.json(rows);
 })(input,res);
 assert.equal(responseHeaders["Cache-Control"],"private, no-store");
 return [answer,body,count];
}
test("isolated Vercel boundary fails closed before accepting credentials or making requests",async()=>{
 for(const patch of [{VERCEL_ENV:"production"},{VERCEL_ENV:undefined},{VERCEL_PROJECT_ID:"elsewhere"}])
  assert.deepEqual(await run(patch),[404,{error:"NOT_FOUND"},0]);
 assert.deepEqual(await run({FARM_V2_ENTRY_ENABLED:"0"}),[503,{error:"FARM_V2_ENTRY_DISABLED"},0]);
 for(const patch of [{SUPABASE_URL:"https://example.invalid"},{SUPABASE_URL:env.SUPABASE_URL+"?unexpected=1"},{SUPABASE_SERVICE_ROLE_KEY:undefined},{FARM_V2_BRIDGE_SHARED_SECRET:undefined}])
  assert.deepEqual(await run(patch),[503,{error:"LAUNCH_VALIDATE_NOT_CONFIGURED"},0]);
 assert.deepEqual(await run({}, {...req,method:"GET"}),[405,{error:"METHOD_NOT_ALLOWED"},0]);
});
test("anonymous, legacy, ambiguous or cross-app requests cannot reach provider",async()=>{
 for(const headers of [{},{"x-replit-shared-secret":"test-only"},{...auth,"x-replit-shared-secret":"test-only"},{"x-farm-v2-shared-secret":"test-only, test-only"}])
  assert.deepEqual(await run({}, {...req,headers}),[401,{error:"INVALID_REPLIT_SECRET"},0]);
 assert.deepEqual(await run({}, {...req,body:{launchToken:"not-a-farm-session"}}),[401,{error:"INVALID_LAUNCH_TOKEN"},0]);
 assert.deepEqual(await run({}, {...req,body:{launchToken:opaque,appId:"other"}}),[400,{error:"MISSING_LAUNCH_TOKEN"},0]);
});
test("actual response shape comes only from authoritative validated session and strictly available catalog",async()=>{
 const [status,body,calls]=await run();
 assert.equal(status,200);assert.equal(calls,2);
 assert.deepEqual(body,{userId:fake.userId,appId:fake.appId,expiresAt:fake.expiresAt});
 for(const bad of [{...fake,appId:"other"},{...fake,expiresAt:"2000-01-01T00:00:00Z"},{error:"not_active"}])
  assert.deepEqual(await run({},req,bad),[401,{error:"LAUNCH_TOKEN_NOT_ACTIVE"},2]);
 assert.deepEqual(await run({},req,fake,[]),[404,{error:"APP_NOT_AVAILABLE"},2]);
 assert.deepEqual(await run({},req,fake,[{id:"qiankun-futian",status:"available",launch_url:"http://not-secure.invalid/"}]),[404,{error:"APP_NOT_AVAILABLE"},2]);
 assert.deepEqual(await run({},req,fake,undefined,true),[503,{error:"LAUNCH_VALIDATE_NOT_CONFIGURED"},2]);
});

test("modern Supabase server API key is put only in apikey, never bearer",async()=>{
  const [status,body,calls]=await run({SUPABASE_SERVICE_ROLE_KEY:"sb_secret_fake_for_testing_only"});
  assert.equal(status,200);assert.equal(calls,2);assert.equal(body.appId,"qiankun-futian");
});
