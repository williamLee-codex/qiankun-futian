import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import {farmAuthorityContext} from "./farm-v2-authority-context";
import {decodeFarmPetState} from "./farm-v2-json-codecs";
import {reconcileMilestonePets, type FarmPetId} from "../../../qiankun-farm/src/game/v2/petRuntime";
import type {PetGrade} from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import type {FarmLandId} from "../../../qiankun-farm/src/game/v2/canonicalLandData";

type Tx = Pick<Parameters<Parameters<typeof db.transaction>[0]>[0], "execute">;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const requestKey = /^[a-zA-Z0-9._:-]{1,120}$/;
export const TERRACE_TAP_PAID_ACTION = "POST:/farm/v2/terrace/grid/tap";
const petGrades = {
  "\u5c0b\u661f\u72ac": "fan", "\u8f9f\u90aa\u72fb\u730a": "ling",
  "\u566c\u6642\u8ae6\u807d": "xian", "\u4e7e\u5764\u9e92\u9e9f": "shen",
} as const satisfies Record<FarmPetId,PetGrade>;
const object=(v:unknown):v is Record<string,unknown> => v!==null && typeof v==="object" && !Array.isArray(v);
const field=(i:unknown):i is FarmLandId=>typeof i==="number" && Number.isInteger(i) && i>=1 && i<=6;
const knownPet=(id:unknown):id is FarmPetId=>typeof id==="string" && Object.hasOwn(petGrades,id);
type FarmLocalFacts = Readonly<{
  historicLands: readonly FarmLandId[];
  heldPetGrades: readonly PetGrade[];
  farmerEntitled: boolean;
}>;
type LocalPowerPrerequisites =
  | {status:"NOT_READY"; reason:"PAID_AUTHORITY_UNVERIFIED"|"LOCKED_FARM_STATE_UNVERIFIED"}
  | {status:"NOT_READY"; reason:"DURABLE_FRIEND_PROOF_REQUIRED"; local: FarmLocalFacts};

/**
 * Unmounted private intake only. Future caller must run this in the same
 * native transaction as tap settlement, after receipt replay and canonical
 * attempt/team/actor locks. This function takes no counts, power, timestamp or
 * qualification from transport, returns no usable strike, issues no receipt,
 * and never reconciles/persists benefits here.
 */
export async function readNaturalTapPowerPrerequisites(
  tx:Tx, scope:{actorId:string;requestId:string},
):Promise<LocalPowerPrerequisites> {
  const {actorId,requestId}=scope;
  const paid=farmAuthorityContext.getStore();
  if(!uuid.test(actorId)||!requestKey.test(requestId)||!paid || paid.userId!==actorId ||
     !uuid.test(paid.operationId) || paid.participants!==undefined || paid.targetQualification!==undefined ||
     !Number.isSafeInteger(paid.qualification) || paid.qualification<0 || paid.qualification>2147483647)
    return {status:"NOT_READY",reason:"PAID_AUTHORITY_UNVERIFIED"};

  // Hold the durable, exact actor/request/role-independent action OPEN barrier
  // through the eventual transaction. Context by itself is not a DB witness.
  const attempt=await tx.execute(sql`SELECT state FROM public.farm_v2_authorization_attempt
    WHERE id=${paid.operationId}::uuid AND user_id=${actorId} AND request_id=${requestId}
      AND action=${TERRACE_TAP_PAID_ACTION} FOR SHARE`);
  if(attempt.rows.length!==1 || attempt.rows[0]?.state!=="OPEN")
    return {status:"NOT_READY",reason:"PAID_AUTHORITY_UNVERIFIED"};

  const result=await tx.execute(sql`SELECT access_state,pet_state FROM public.farm_v2_player_state
    WHERE user_id=${actorId} AND first_farm_entered_at IS NOT NULL FOR SHARE`);
  const row=result.rows[0];
  const unavailable={status:"NOT_READY",reason:"LOCKED_FARM_STATE_UNVERIFIED"} as const;
  if(result.rows.length!==1 || !row || !object(row.access_state) || !object(row.pet_state))
    return unavailable;
  const {historicallyUnlocked,firstUnlockedAt}=row.access_state;
  const {owned}=row.pet_state;
  if(!Array.isArray(historicallyUnlocked)||!historicallyUnlocked.every(field)||
     !historicallyUnlocked.includes(1)||new Set(historicallyUnlocked).size!==historicallyUnlocked.length||
     !object(firstUnlockedAt)||Object.keys(firstUnlockedAt).length!==historicallyUnlocked.length||
     !historicallyUnlocked.every(id=> {
       const time=firstUnlockedAt[id];return typeof time==="number" && Number.isSafeInteger(time) && (id===1?time>=0:time>0);
     }) ||
     !Array.isArray(owned)||!owned.every(knownPet)||new Set(owned).size!==owned.length) return unavailable;

  // Only held pets matter here. No activation, feeding, or health check affects
  // membership in this owned set. Zero is not a sampled clock; the normalized
  // inactive input makes the existing reconciler operate on entitlement alone.
  const pets=reconcileMilestonePets({
    state:decodeFarmPetState({owned,activePetId:null,activeUntil:null}),
    effectivePaidCrystals:paid.qualification,now:0,
  });
  return {status:"NOT_READY",reason:"DURABLE_FRIEND_PROOF_REQUIRED",local:{
    historicLands:[...historicallyUnlocked].sort((a,b)=>a-b),
    heldPetGrades:Object.keys(petGrades).filter((id):id is FarmPetId=>knownPet(id)&&pets.owned.has(id)).map(id=>petGrades[id]),
    farmerEntitled:paid.qualification>=999,
  }};
}
