import type {PoolConfig} from "pg";
const host="ep-round-mouse-bihg7t2g.c-5.ap-southeast-1.aws.neon.tech";
export const farmFriendQaRoles=["farm_v2_qa_friend_runtime","farm_v2_qa_friend_verifier"] as const;
export type FarmFriendQaRole=typeof farmFriendQaRoles[number];
/** Parse only the two independently proven isolated roles. A general Farm
 * DATABASE_URL, pooler hostname, or any other deployment never matches. */
export function farmFriendQaConnectionConfig(env:Readonly<Record<string,string|undefined>>,role:FarmFriendQaRole):PoolConfig|null{
 if(env.VERCEL_ENV!=="preview"||env.VERCEL_TARGET_ENV!=="fixed664-qa"||
    env.VERCEL_PROJECT_ID!=="prj_yHLoOaazys2QKouxgRwWox4czYRy"||
    env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1!=="1"||
    env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1!=="0"||env.FARM_V2_FRIEND_BATCH_OPERATOR_V1!=="0"||
    env.FARM_V2_FRIEND_HOSTED_PREVIEW!=="0"||!farmFriendQaRoles.includes(role))return null;
 const source=env[role==="farm_v2_qa_friend_runtime"?"FARM_FRIEND_QA_RUNTIME_DATABASE_URL":"FARM_FRIEND_QA_VERIFIER_DATABASE_URL"];
 try{
  const url=new URL(source??"");
  if(!["postgresql:","postgres:"].includes(url.protocol)||url.hostname!==host||
     url.port||url.hash||url.username!==role||url.pathname!=="/farm_friend_trade_qa"||
     url.search!=="?sslmode=verify-full"||!url.password)return null;
  return {host,user:role,database:"farm_friend_trade_qa",port:5432,password:decodeURIComponent(url.password),
    ssl:{rejectUnauthorized:true},connectionTimeoutMillis:5000,idleTimeoutMillis:10000,
    allowExitOnIdle:true,max:role==="farm_v2_qa_friend_runtime"?6:2,
    options:"-c statement_timeout=12000 -c idle_in_transaction_session_timeout=18000"};
 }catch{return null;}
}
