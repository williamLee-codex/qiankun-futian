import type {composeNativeCandidatePlayerBatch} from "./farm-v2-friend-player-batch-native";
import type {CandidateFriendDatabase} from "./farm-v2-friend-candidate-db";
import type {planRestrictedFriendAssets} from "./farm-v2-friend-restricted-asset-plan";
import type {friendBatchChildId} from "./farm-v2-borrow-all";
import type {FriendBatchInvocation} from "./farm-v2-friend-player-batch";
type Open=Parameters<typeof composeNativeCandidatePlayerBatch>[0]["openBoundJournal"];
type Scope=Parameters<Open>[0]["scope"];
type Journal=NonNullable<Awaited<ReturnType<Open>>>;
type Input={actorId:string;launchToken:string;requestId:string;kind:"ASSIST"|"BORROW"};
export function bindFarmQaReleaseChild(args:{
 input:Input;request:Request;scope:Scope;db:CandidateFriendDatabase["pool"];journal:Journal;
 checkLive():Promise<boolean>;deriveChildId:typeof friendBatchChildId;
 compute(p:Omit<Parameters<typeof planRestrictedFriendAssets>[0],"revisedSpiritRules">):ReturnType<typeof planRestrictedFriendAssets>;
 audit?(row:unknown):void;
}):Promise<Pick<FriendBatchInvocation,"mutateHeldChild"|"readChildReceipt">>;
