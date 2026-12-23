import type {KeyObject} from "node:crypto";
type ScopedQuery={query(sql:string,params:unknown[]):Promise<{rows:Record<string,unknown>[]} >};
export function recoverProductionFriendPair(input:{operationId:string;caseId:string;operator:string;evidence:string},
sources:{verifyOperatorRuntime:()=>Promise<boolean>;farm:ScopedQuery;core:ScopedQuery;
audit(row:Record<string,unknown>):Promise<void>;lostBegin?:{publicKey:KeyObject;pins:Record<string,string>}}):Promise<{settled:true;outcome:"COMMITTED"|"NO_WRITE";receipt:unknown}>;
export function recoverRegisteredNoBeginFriendPair(input:{pair:{actorId:string;targetId:string;parentId:string;requestId:string;kind:"ASSIST"|"BORROW";dayStart:number;operationId:string;targetOperationId:string};caseId:string;operator:string;evidence:string},
sources:{verifyOperatorRuntime:()=>Promise<boolean>;farm:ScopedQuery;core:ScopedQuery;audit(row:Record<string,unknown>):Promise<void>}):Promise<{settled:true;outcome:"NO_WRITE";receipt:null}>;
