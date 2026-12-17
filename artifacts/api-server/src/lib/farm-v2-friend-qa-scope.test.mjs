import test from "node:test";
import assert from "node:assert/strict";
import {readHostedFarmFriendScope} from "./farm-v2-friend-qa-scope.mjs";

const now=()=>1000;
const env={VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"fixed664-qa",VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy",
 VERCEL_URL:"isolated-farm.vercel.app",VERCEL_DEPLOYMENT_ID:"dpl_"+"r".repeat(25),VERCEL_GIT_COMMIT_SHA:"a".repeat(40),
 FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1",FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:"0",
 FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0",FARM_V2_FRIEND_HOSTED_PREVIEW:"0"};
const scope={profile:"fixed664-qa",farmHost:env.VERCEL_URL,farmDeployment:env.VERCEL_DEPLOYMENT_ID,farmSource:env.VERCEL_GIT_COMMIT_SHA,
 coreHost:"isolated-core.vercel.app",coreDeployment:"dpl_"+"s".repeat(25),coreSource:"b".repeat(40),expiresAt:2000,
 marker:"77777777-7777-4777-8777-777777777777",qaActors:["f0aff262-c929-4b5f-a12c-a233bab02acb"],keyId:"c".repeat(64)};

test("reads a scope with the exact role and immutable deployment parameters",async()=>{
 const pool={options:{user:"farm_v2_qa_friend_runtime",database:"farm_friend_trade_qa"},async query(sql,params){
  assert.match(sql,/read_candidate_scope/);
  assert.deepEqual(params,[env.VERCEL_URL,env.VERCEL_DEPLOYMENT_ID,env.VERCEL_GIT_COMMIT_SHA]);
  return {rows:[{scope}]};
 }};
 const result=await readHostedFarmFriendScope(pool,env,now);
 assert.equal(result?.coreOrigin,"https://isolated-core.vercel.app");
 assert.ok(Object.isFrozen(result.qaActors));
});

test("blocks out-of-scope environments without querying and rejects bad pins",async()=>{
 let queries=0;
 const pool={options:{user:"farm_v2_qa_friend_runtime",database:"farm_friend_trade_qa"},async query(){
  queries++;
  return {rows:[{scope:{...scope,expiresAt:1000}}]};
 }};
 assert.equal(await readHostedFarmFriendScope(pool,{...env,VERCEL_ENV:"production"},now),null);
 assert.equal(await readHostedFarmFriendScope(pool,{...env,VERCEL_TARGET_ENV:"preview"},now),null);
 assert.equal(await readHostedFarmFriendScope({...pool,options:{...pool.options,user:"neondb_owner"}},env,now),null);
 assert.equal(queries,0);
 assert.equal(await readHostedFarmFriendScope(pool,env,now),null);
 assert.equal(queries,1);
});
