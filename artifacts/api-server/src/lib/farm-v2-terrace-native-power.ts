import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import { rollTianPower,tianPower } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import { readNaturalTapPowerPrerequisites } from "./farm-v2-terrace-local-power";

type Tx = Pick<Parameters<Parameters<typeof db.transaction>[0]>[0], "execute">;
type LockedScope = { actorId:string; requestId:string; teamId:string; week:string; authorityAt:string };
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const week=/^\d{4}-\d{2}-\d{2}$/;

/** Server-only: call after begin_clock_safe_tap_v1, in the same native transaction.
 * This is power only; it never claims quota, seals a chest or records event results. */
export async function readLockedNaturalTapBaseRoll(tx:Tx, scope:LockedScope) {
 const { actorId,requestId,teamId,week:w,authorityAt }=scope;
 if(!uuid.test(teamId)||!week.test(w)||!Number.isFinite(Date.parse(authorityAt)))
   return {status:"NOT_READY",reason:"TAP_SCOPE_UNVERIFIED"} as const;
 const evidence=await readNaturalTapPowerPrerequisites(tx,{actorId,requestId});
 if(evidence.reason!=="DURABLE_FRIEND_PROOF_REQUIRED")return evidence;
 // SQL binds to the actual occupied seat and holds the verified relationships.
 // Alias advertises bigint-free INT count; malformed/count errors cannot become zero.
 const r=await tx.execute(sql`SELECT farm_v2_terrace.lock_native_strike_friend_count_v1(
   ${actorId}::uuid,${teamId}::uuid,${w}::date,${authorityAt}::timestamptz) AS friends, random() AS wave`);
 const row=r.rows[0], friends=row?.friends, wave=row?.wave;
 if(r.rows.length!==1||typeof friends!=="number"||!Number.isInteger(friends)||friends<0||friends>80||
    typeof wave!=="number"||!Number.isFinite(wave)||wave<0||wave>=1)
   return {status:"NOT_READY",reason:"FRIEND_OR_ROLL_UNVERIFIED"} as const;
 const power=tianPower({
   lands:Object.fromEntries(evidence.local.historicLands.map(land=>[land,true])),
   petGrades:evidence.local.heldPetGrades, friends, farmerEntitled:evidence.local.farmerEntitled,
 });
 return {status:"READY",baseStrike:rollTianPower(power.extra,wave)} as const;
}
