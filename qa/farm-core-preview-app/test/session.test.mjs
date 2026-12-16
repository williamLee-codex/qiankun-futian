import { createHandler } from "../api/replit/farm-v2/session.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
const at=1760000000000, now=at/1000, userId=randomUUID();
const env={VERCEL_ENV:"preview",VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",SUPABASE_URL:"https://jfedyxmfnhghwvszsycg.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"sb_secret_FAKE",FARM_V2_BRIDGE_SHARED_SECRET:"mock-bridge",FARM_V2_ENTRY_ENABLED:"1",LAUNCH_TOKEN_SECRET:"fake-launch-only-32-characters-plus"};
const hs=x=>createHash("sha256").update(x).digest("hex");
function sign(claims={},h={alg:"HS256"},key=env.LAUNCH_TOKEN_SECRET){
 const e=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
 const msg=e(h)+"."+e({userId,appId:"qiankun-futian",iat:now,exp:now+300,jti:randomUUID(),...claims});
 return msg+"."+createHmac("sha256",key).update(msg).digest("base64url");
}
const some=sign(), calls=[];
let override;
async function dispatch(options={},params={},body={action:"exchange",launchToken:some}){
 let status,result,headers={}; calls.length=0;
 await createHandler({...env,...options},async(url,opt)=>{
  calls.push([url,opt]);assert.equal(opt.headers.apikey,env.SUPABASE_SERVICE_ROLE_KEY);assert.equal(opt.headers.authorization,undefined);
  assert.equal(opt.redirect,"error");assert.equal(new URL(url).origin,env.SUPABASE_URL);
  return Response.json(override??(url.includes("/apps?")?[{id:"qiankun-futian",status:"available",launch_url:"https://farm.invalid"}]:{userId,appId:"qiankun-futian",expiresAt:new Date(at+900000).toISOString(),revoked:true,private:"drop"}));
 },()=>at)({method:"POST",headers:{"x-farm-v2-shared-secret":"mock-bridge"},body,...params},{setHeader(k,v){headers[k]=v},status(i){status=i;return this},json(r){result=r}});
 assert.equal(headers["Cache-Control"],"private, no-store");
 return [status,result];
}
test("rejects wrong deployment, flag, provider, legacy bridge, GET and fallback key before network",async()=>{
 for(const p of [{VERCEL_ENV:"production"},{VERCEL_PROJECT_ID:"wrong"},{FARM_V2_ENTRY_ENABLED:"0"},{SUPABASE_URL:"https://wrong.invalid"},{LAUNCH_TOKEN_SECRET:undefined,OTHER_KEY:env.LAUNCH_TOKEN_SECRET}]){
  assert.notEqual((await dispatch(p))[0],200);assert.equal(calls.length,0);
 }
 for(const p of [{headers:{}},{headers:{"x-farm-v2-shared-secret":"mock-bridge","x-replit-shared-secret":"mock-bridge"}},{method:"GET"}]){
  assert.notEqual((await dispatch({},p))[0],200);assert.equal(calls.length,0);
 }
});
test("rejects bad JWT, bad algorithm, future issue, expired, invalid duration, and foreign-app before RPC",async()=>{
 for(const token of [sign({}, {alg:"none"}),sign({}, undefined,"different"),sign({iat:now+6}),sign({iat:now-250,exp:now-6}),sign({exp:now+301}),sign({appId:"foreign"})]){
  assert.notEqual((await dispatch({}, {}, {action:"exchange",launchToken:token}))[0],200);assert.equal(calls.length,0);
 }
});
test("verified exchange deterministically retries, only sends hashes and strips backend fields",async()=>{
 const [a,x]=await dispatch();const [b,y]=await dispatch();
 assert.equal(a,200);assert.equal(b,200);assert.deepEqual(x,y);assert.match(x.sessionToken,/^fvs1\.[A-Za-z0-9_-]{43}$/);
 assert.equal(x.private,undefined);assert.equal(calls.length,2);assert.match(calls[1][0],/\/farm_v2_exchange_session$/);
 assert.deepEqual(JSON.parse(calls[1][1].body),{p_user_id:userId,p_source_token_hash:hs(some),p_session_token_hash:hs(x.sessionToken)});
 const [c,z]=await dispatch({}, {}, {action:"revoke",launchToken:x.sessionToken});
 assert.deepEqual([c,z],[200,{revoked:true}]);assert.match(calls[0][0],/\/farm_v2_use_session$/);
 assert.deepEqual(JSON.parse(calls[0][1].body),{p_token_hash:hs(x.sessionToken),p_revoke:true});
 override={error:"FARM_SESSION_NOT_ACTIVE"};
 assert.deepEqual(await dispatch({}, {}, {action:"revoke",launchToken:x.sessionToken}),[401,{error:"FARM_SESSION_NOT_ACTIVE"}]);
});
