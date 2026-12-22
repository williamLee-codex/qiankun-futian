import type {Pool,PoolClient} from "pg";
import type {KeyObject} from "node:crypto";
import type {FarmHostedQaScope} from "./farm-v2-friend-qa-scope.mjs";
import type {composeNativeCandidatePlayerBatch} from "./farm-v2-friend-player-batch-native";
type Open=Parameters<typeof composeNativeCandidatePlayerBatch>[0]["openBoundJournal"];
export function makeFarmScopedCandidateJournal(config:{
 runtimePool:Pool;verifierPool:Pool;ambientPools:readonly Pool[];coreSecret:string|undefined;
 sendPlatform(url:URL,init:RequestInit):Promise<Response>;now?:()=>number;releaseProof?:boolean;
 loadPinnedScope():Promise<FarmHostedQaScope|null>;
 verifyPoolBinding(pool:Pool,scope:FarmHostedQaScope):Promise<boolean>;
 attestVerifierConnection(client:PoolClient,scope:unknown):Promise<boolean>;
 verifyActiveLaunch(request:Request,token:string,scope:unknown):Promise<{
  actorId:string; appId:"qiankun-futian";issuerRef:string;active:true;expiresAt:number;
 }|null>;
 resolvePinnedKeys(scope:FarmHostedQaScope):Promise<{
  pins:FarmHostedQaScope;key:KeyObject;farmSign:KeyObject;fingerprint:string;farmFingerprint:string;
 }|null>;
}):Open;
