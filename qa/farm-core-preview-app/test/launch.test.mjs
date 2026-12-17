import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createHandler} from '../api/apps/qiankun-futian/launch.mjs';
const id='80000000-0000-4000-8000-000000000001';
const scope='https://jfedyxmfnhghwvszsycg.supabase.co';
const env={VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_0hL06cdlv0cUn60xaEjjWDinuEw0',FARM_V2_ENTRY_ENABLED:'1',
 SUPABASE_URL:scope,FARM_V2_BRIDGE_SHARED_SECRET:'b'.repeat(64),LAUNCH_TOKEN_SECRET:'a'.repeat(64),
 SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture',FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',FARM_V2_TEST_ACTOR_ID:id};
const req={method:'POST',headers:{'x-farm-v2-shared-secret':'b'.repeat(64),authorization:'Bearer real.provider.jwt'}};
const catalog={id:'qiankun-futian',status:'available',launch_url:'https://farm-v2-integration-release-c6f3778-test123.vercel.app/farm-v2/'};
const user={id,aud:'authenticated',is_anonymous:false,email_confirmed_at:'2026-12-16T04:00:00.000Z'};
const clock=()=>1_797_397_000_000;
const result=(status,value)=>({status,ok:status>=200&&status<300,json:async()=>value});
function provider(overrides={}) {
 const seen=[];
 async function fetch(url,opts){
  seen.push({url,opts});
  if(url.endsWith('/auth/v1/user')) {assert.equal(opts.headers.apikey,env.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY);assert.equal(opts.headers.authorization,req.headers.authorization);return result(overrides.userStatus??200,overrides.user??user);}
  assert.equal(opts.headers.apikey,env.SUPABASE_SERVICE_ROLE_KEY);assert.ok(!opts.headers.authorization);
  if(url.includes('/rpc/farm_v2_identity_active'))return result(200,overrides.active??true);
  if(url.includes('/apps?'))return result(200,overrides.catalog??[catalog]);
  if(url.endsWith('/launch_tokens'))return result(overrides.writeStatus??201,null);
  throw Error('unexpected URL');
 }
 return {seen,fetch};
}
async function run(request=req,e=env,source=provider()){
 const out={headers:{},setHeader(k,v){this.headers[k]=v;},status(status){this.code=status;return this;},json(body){this.body=body;}};
 await createHandler(e,source.fetch,clock)(request,out);return {...out,seen:source.seen};
}
test('deployment and user input gates never call an upstream',async()=>{
 const attempts=[
   [req,{...env,VERCEL_ENV:'production'},404],
   [req,{...env,VERCEL_PROJECT_ID:'prj_wrong'},404],
   [req,{...env,FARM_V2_ENTRY_ENABLED:'0'},503],
   [req,{...env,SUPABASE_URL:'https://different.supabase.co'},503],
   [req,{...env,FARM_V2_TEST_ACTOR_ID:undefined},503],
   [{...req,method:'GET'},env,405],
   [{...req,headers:{...req.headers,'x-replit-shared-secret':'old'}},env,401],
   [{...req,headers:{authorization:req.headers.authorization}},env,401],
   [{...req,headers:{...req.headers,authorization:'Bearer no-jwt'}},env,401],
   [{...req,body:{userId:id}},env,400],
 ];
 for(const [request,config,expect] of attempts){const x=await run(request,config);assert.equal(x.code,expect);assert.equal(x.seen.length,0);}
});
test('nonallowlisted, anonymous, suspended, or wrong app cannot store a launch',async()=>{
 const cases=[
   [{user:{...user,id:'80000000-0000-4000-8000-000000000099'}},403],
   [{user:{...user,is_anonymous:true}},403],
   [{active:false},403],
   [{catalog:[{...catalog,launch_url:'https://www.yuceluopan.com/farm-v2/'}]},404],
   [{userStatus:401},401],
 ];
 for(const [c,status] of cases){const x=await run(req,env,provider(c));assert.equal(x.code,status);assert.ok(x.seen.every(o=>!o.url.endsWith('/launch_tokens')));}
});
test('issues a short signed launch only after persistence and never exposes secrets',async()=>{
 const {code,body,seen,headers}=await run();assert.equal(code,200);
 assert.equal(headers['Cache-Control'],'private, no-store');
 const [head,claims,signature]=body.launchToken.split('.');
 const payload=JSON.parse(Buffer.from(claims,'base64url'));
 assert.deepEqual(JSON.parse(Buffer.from(head,'base64url')),{alg:'HS256'});
 assert.equal(payload.userId,id);assert.equal(payload.appId,'qiankun-futian');
 assert.equal(payload.exp-payload.iat,240);
 assert.equal(signature,createHmac('sha256',env.LAUNCH_TOKEN_SECRET).update(head+'.'+claims).digest('base64url'));
 const last=seen.at(-1);assert.ok(last.url.endsWith('/launch_tokens'));
 assert.deepEqual(JSON.parse(last.opts.body),{token_hash:createHash('sha256').update(body.launchToken).digest('hex'),user_id:id,app_id:'qiankun-futian',expires_at:body.expiresAt});
 assert.ok(seen.every(o=>o.url.startsWith(scope)&&o.opts.redirect==='error'));
 assert.equal((await run(req,env,provider({writeStatus:403}))).body.error,'FARM_TEST_LAUNCH_UNAVAILABLE');
});
