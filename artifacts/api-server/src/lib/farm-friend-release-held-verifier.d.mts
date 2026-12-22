import type { KeyObject } from "node:crypto";
import type { FriendReleasePair } from "./farm-friend-production-binder.mjs";
type Qualification = {effectivePaidCrystals:number;targetPaidCrystals:number;heldDigest:string};
type Persistence = FriendReleasePair & Qualification & {verifiedAtMs:number;expiresAtMs:number};
export function makeProductionHeldVerifier(input:{
 pins:Record<string,string>;publicKey:KeyObject;storeVerifiedHold(claim:Readonly<Persistence>):Promise<(Persistence&{persisted:true})|null>;
 clock?:()=>number;
}):(pair:Readonly<FriendReleasePair>, raw:unknown)=>Promise<(FriendReleasePair&Qualification&{persisted:true;expiresAt:number})|null>;
