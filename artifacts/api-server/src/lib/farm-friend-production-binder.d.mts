export type FriendReleaseKind = "ASSIST"|"BORROW";
export type FriendReleaseScope = {actorId:string;targetId:string;parentId:string;requestId:string;kind:FriendReleaseKind;dayStart:number};
export type FriendReleasePair = FriendReleaseScope & {operationId:string;targetOperationId:string};
export type FriendReleaseAction = {actorId:string;targetId:string;requestId:string;expectedFarmDayStart:number};
export type FriendReleaseChildReceipt = {successful:boolean;landIds:number[]};
export type FriendReleaseRow = FriendReleasePair&{state:"COMMITTED"|"OPEN";coreSettled:boolean;durableFinalized:boolean;receipt:unknown};
export function bindProductionFriendBatchChild(input:Readonly<{
  actorId:string;launchToken:string;requestId:string;kind:FriendReleaseKind;
}>,ports:{
  verifyRuntime():Promise<boolean>;
  verifyCoreLaunch(token:string):Promise<{appId:string;actorId:string}>;
  deriveChildId(a:string,p:string,t:string,k:FriendReleaseKind):string;
  readPair(scope:FriendReleaseScope):Promise<FriendReleaseRow|null>;
  registerHeldChild(scope:FriendReleaseScope):Promise<(FriendReleasePair&{created:boolean})|null>;
  beginRosterHeldChild(pair:FriendReleasePair,token:string):Promise<unknown>;
  verifyAndPersistHeldGrant(pair:FriendReleasePair,raw:unknown):Promise<(FriendReleasePair&{persisted:true;expiresAt:number})|null>;
  runAssetTransaction(pair:FriendReleasePair,loadRoster:()=>Promise<unknown>):Promise<unknown>;
  settleHeldChild(pair:FriendReleasePair,token:string):Promise<(FriendReleasePair&{settled:true})|null>;
  recordCommittedEnd(pair:FriendReleasePair):Promise<boolean>;
}):Promise<{readChildReceipt(action:FriendReleaseAction):Promise<FriendReleaseChildReceipt|null>;
mutateHeldChild(action:FriendReleaseAction,loadRoster:()=>Promise<unknown>):Promise<FriendReleaseChildReceipt>}>;
