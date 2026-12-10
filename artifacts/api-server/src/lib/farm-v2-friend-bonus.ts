import {sql} from "drizzle-orm";
import type {db} from "@workspace/db";
import {additiveFarmHarvestEnabled} from "./farm-v2-harvest-policy";
type FarmTransaction=Parameters<Parameters<typeof db.transaction>[0]>[0];

export function farmFriendBonusEnabled(){
  return additiveFarmHarvestEnabled() && process.env.FARM_V2_FRIEND_BONUS_ENABLED==="1";
}
export function parseVerifiedFriendCount(count:unknown){
  if(typeof count!=="number" || !Number.isSafeInteger(count) || count<0 || count>2147483647)
    throw new Error("FARM_FRIEND_BONUS_AUTHORITY_UNAVAILABLE");
  return {activeFriendCount:count,percent:Math.floor(count/5)};
}

export async function readFarmFriendBonusInTransaction(tx:FarmTransaction,userId:string){
  if(!farmFriendBonusEnabled())return undefined;
  const result=await tx.execute(sql`select farm_v2_rewards.read_verified_friend_count(${userId}) as count`);
  return parseVerifiedFriendCount(result.rows[0]?.count);
}
