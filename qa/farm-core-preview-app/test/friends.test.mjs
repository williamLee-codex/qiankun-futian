import {test} from "node:test";
import assert from "node:assert/strict";
import {createHandler} from "../api/replit/farm-v2/friends.mjs";
const id=n=>"aaaaaaaa-aaaa-aaaa-aaaa-"+n.toString(16).padStart(12,"0");
const actor=id(1),peer=id(2);
const env={VERCEL_ENV:"preview",VERCEL_PROJECT_ID:"prj_0hL06cdlv0cUn60xaEjjWDinuEw0",FARM_V2_ENTRY_ENABLED:"1",SUPABASE_URL:"https://jfedyxmfnhghwvszsycg.supabase.co",FARM_V2_TEST_ACTOR_ID:actor,FARM_V2_BRIDGE_SHARED_SECRET:"stub",SUPABASE_SERVICE_ROLE_KEY:"stub-key"};
for(const count of [0,1,29,30,31,49,50,51,-1,-2]) test("roster "+count,async()=>{
 let result,status,calls=0;
 const friends=Array.from({length:Math.max(0,count)},(_,k)=>({id:id(k+2)}));
 const fetcher=async(url,opt)=>{
  if(url.includes("/apps?"))return Response.json([{id:"qiankun-futian",status:"available",launch_url:"https://example.com/farm"}]);
  if(url.endsWith("farm_v2_use_session"))return Response.json({userId:count===-1?peer:actor,appId:"qiankun-futian",expiresAt:"2100-01-01T00:00:00Z"});
  calls++;
  assert.ok(url.endsWith("farm_v2_read_friend_access"));
  assert.deepEqual(JSON.parse(opt.body),{p_owner_id:actor,p_target_id:null});
  return count===-2?Response.json({code:"PGRST202"},{status:404}):Response.json({friends});
 };
 await createHandler(env,fetcher)({method:"POST",headers:{"x-farm-v2-shared-secret":"stub"},body:{launchToken:"fvs1."+"a".repeat(43)}},{setHeader(){},status(n){status=n;return this},json(d){result=d}});
 assert.equal(status,count===-1?403:count===-2?503:200);
 assert.equal(calls,count===-1?0:1);
 if(count>=0)assert.deepEqual(result,{friends});
 else assert.equal(result.error,count===-1?"FRIEND_NOT_ALLOWED":"FRIEND_AUTHORITY_UNAVAILABLE");
});
