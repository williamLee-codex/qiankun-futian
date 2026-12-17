import {test,expect} from "vitest";
import {farmFriendQaConnectionConfig} from "./farm-friend-qa-connection";
const runtime="farm_v2_qa_friend_runtime",verifier="farm_v2_qa_friend_verifier";
const root="ep-round-mouse-bihg7t2g.c-5.ap-southeast-1.aws.neon.tech/farm_friend_trade_qa?sslmode=verify-full";
const qa={VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"fixed664-qa",VERCEL_PROJECT_ID:"prj_yHLoOaazys2QKouxgRwWox4czYRy",
 FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:"1",FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:"0",
 FARM_V2_FRIEND_BATCH_OPERATOR_V1:"0",FARM_V2_FRIEND_HOSTED_PREVIEW:"0",
 FARM_FRIEND_QA_RUNTIME_DATABASE_URL:"postgresql://"+runtime+":synthetic@"+root,
 FARM_FRIEND_QA_VERIFIER_DATABASE_URL:"postgresql://"+verifier+":synthetic@"+root};
test("dedicated Farm preview uses exact roles, direct TLS and enough sessions without modifying the ordinary pool",()=>{
 expect(farmFriendQaConnectionConfig(qa,runtime)).toMatchObject({database:"farm_friend_trade_qa",user:runtime,max:6,ssl:{rejectUnauthorized:true}});
 expect(farmFriendQaConnectionConfig(qa,verifier)).toMatchObject({database:"farm_friend_trade_qa",user:verifier,max:2});
});
test("production, another preview, privilege substitution and passwordless connections are closed",()=>{
 for(const bad of [{VERCEL_ENV:"production"},{VERCEL_TARGET_ENV:"preview"},{VERCEL_PROJECT_ID:"other"},
   {FARM_FRIEND_QA_RUNTIME_DATABASE_URL:"postgresql://neondb_owner:synthetic@"+root},
   {FARM_FRIEND_QA_RUNTIME_DATABASE_URL:"postgresql://"+runtime+"@"+root},
   {FARM_FRIEND_QA_RUNTIME_DATABASE_URL:"postgresql://"+runtime+":synthetic@"+root.replace("verify-full","disable")}])
  expect(farmFriendQaConnectionConfig({...qa,...bad},runtime)).toBeNull();
});
