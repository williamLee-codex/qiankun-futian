type ScopedQuery={query(sql:string,params:unknown[]):Promise<{rows:Record<string,unknown>[]} >};
export function recoverProductionFriendPair(input:{operationId:string;caseId:string;operator:string;evidence:string},
sources:{verifyOperatorRuntime:()=>Promise<boolean>;farm:ScopedQuery;core:ScopedQuery;
audit(row:Record<string,unknown>):Promise<void>}):Promise<{settled:true;outcome:"COMMITTED"|"NO_WRITE";receipt:unknown}>;
