export type ReleasedFriendBatchKind="ASSIST"|"BORROW";
export type ReleasedFriendBatchReceipt={
  status:"complete"|"pending"|"expired";successful:number;skipped:number;pending:number;
};
type BatchState={status:"ready"|"unavailable"}|ReleasedFriendBatchReceipt;
type Call=(path:string,method:"GET"|"POST",requestId:string)=>Promise<Response>;
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const paths={ASSIST:"farm/v2/friends/assist-all",BORROW:"farm/v2/friends/borrow-all"} as const;
const unavailable=()=>({status:"unavailable"} as const);

export function makeReleasedFriendBatchTransport(call:Call){
  const inFlight=new Map<string,Promise<BatchState>>();
  async function read(path:string, requestId:string,method:"GET"|"POST"):Promise<BatchState>{
    try {
      const r=await call(path,method,requestId);
      const body=await r.json().catch(()=>null);
      if (method==="GET"&&r.status===404&&body?.error==="FRIEND_BATCH_RECEIPT_NOT_FOUND"&&body.batchReady===true)
        return {status:"ready"};
      if (!r.ok||!["complete","pending","expired"].includes(body?.status))return unavailable();
      const {status,successful,skipped,pending}=body;
      if (![successful,skipped,pending].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=512) ||
          successful+skipped+pending>512 || status==="complete"&&pending!==0) return unavailable();
      return {status,successful,skipped,pending};
    }catch{return unavailable();}
  }
  function inspect(kind:ReleasedFriendBatchKind,requestId:string){
    if(!Object.hasOwn(paths,kind)||!id.test(requestId))return Promise.resolve(unavailable());
    return read(paths[kind],requestId,"GET");
  }
  function submit(kind:ReleasedFriendBatchKind,requestId:string):Promise<BatchState> {
    if(!Object.hasOwn(paths,kind)||!id.test(requestId))return Promise.resolve(unavailable());
    const key=paths[kind]+":"+requestId;
    const active=inFlight.get(key);
    if(active)return active;
    const promise=(async()=>{
      const state=await inspect(kind,requestId);
      // Only an attested open server or exact pending receipt can authorize a
      // submit attempt. Never invent a replacement request ID on ambiguity.
      if(state.status!=="ready"&&state.status!=="pending")return state;
      return read(paths[kind],requestId,"POST");
    })().finally(()=>inFlight.delete(key));
    inFlight.set(key,promise);
    return promise;
  }
  return Object.freeze({inspect,submit});
}
