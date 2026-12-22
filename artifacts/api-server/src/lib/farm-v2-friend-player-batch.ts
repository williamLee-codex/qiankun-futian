import {runJournaledBorrowAll,type BorrowAllJournal,type JournalEntry} from "./farm-v2-borrow-all-journal";
import {verifyFriendBatchStageRoster} from "./farm-v2-friend-batch-stage-core";
import {verifyFriendBatchUnlock,runBorrowAllPlan,type FriendBatchKind,type BorrowAllResult} from "./farm-v2-borrow-all";

const appId="qiankun-futian";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const token=/^Bearer (fvs1\.[A-Za-z0-9_-]{43})$/;
const closed=()=>Response.json({error:"FRIEND_BATCH_NOT_ENABLED"},{status:404,headers:{"Cache-Control":"private, no-store"}});
const msg=(status:number,body:object)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const finiteCount=(n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=512;
type Mode="start"|"resume"|"receipt";
type Child=Parameters<typeof runJournaledBorrowAll>[0]["borrow"];
type ReadChild=NonNullable<Parameters<typeof runJournaledBorrowAll>[0]["lookupReceipt"]>;
type Roster=Parameters<typeof verifyFriendBatchStageRoster>[1];
export type FriendBatchInvocation = {
  actorId:string;
  appId:"qiankun-futian";
  requestId:string;
  kind:FriendBatchKind;
  signedCoreProofExpires:number;
  sessionExpires:number;
  profile:"fixed664-qa";
  qaActors:readonly string[];
  journal:BorrowAllJournal;
  roster:Roster;
  checkPrivateScope():Promise<boolean>;
  withBatchLock(key:string,fn:()=>Promise<BorrowAllResult>):Promise<BorrowAllResult|null>;
  mutateHeldChild(action:Parameters<Child>[0],loadRoster:()=>ReturnType<typeof verifyFriendBatchStageRoster>):ReturnType<Child>;
  readChildReceipt:ReadChild;
  /** Strictly read-only: a finalized child may be reported, never ended or mutated here. */
  peekSettledChildReceipt?:ReadChild;
};
type ServiceDependencies = {
  enabled():boolean;
  now():number;
  /** The native private composition verifies session, signed Core peer, immutable
   * dual scope/QA actor allowlist and same exact Farm journal/transaction role. */
  open(request:Request,input:{launchToken:string;requestId:string;kind:FriendBatchKind}):Promise<FriendBatchInvocation|null>;
};
function safeResult(x:BorrowAllResult){
 if(!x || !["complete","pending","expired"].includes(x.status) ||
   ![x.successful,x.skipped,x.pending].every(finiteCount) || x.successful+x.skipped+x.pending>512 ||
   (x.status==="complete" && x.pending!==0))throw new Error("INVALID_FRIEND_BATCH_RECEIPT");
 const base={status:x.status,successful:x.successful,skipped:x.skipped,pending:x.pending};
 if(x.blocked==="FRIEND_BATCH_LOCKED" && finiteCount(x.effectiveFriendCount) && [30,50].includes(x.required??0))
   return {...base,blocked:x.blocked,effectiveFriendCount:x.effectiveFriendCount,required:x.required};
 return base;
}
function checkPlan(row:JournalEntry,inv:FriendBatchInvocation,actors:Set<string>){
 const plan=row.plan;
 if(plan.actorId!==inv.actorId || plan.requestId!==inv.requestId)throw new Error("FRIEND_BATCH_SUBJECT_MISMATCH");
 if((plan.kind??"BORROW")!==inv.kind)throw new Error("REQUEST_ID_ACTION_MISMATCH");
 if(!Array.isArray(plan.targets)||plan.targets.length>512||plan.targets.some(t=>!actors.has(t.targetId)||t.targetId===inv.actorId))
   throw new Error("FRIEND_BATCH_SUBJECT_MISMATCH");
 return row;
}
/** Unmounted player-facing service; no Express/shared route registration.
 * Deliberately no fallback to stage loopback, ordinary pairs, or empty roster. */
export function makeFriendBatchPlayerService(deps:ServiceDependencies){
 return async(request:Request,input:{mode:Mode;requestId:string;kind:FriendBatchKind})=>{
  if(!deps.enabled())return closed();
  if(request.method!==(input.mode==="receipt"?"GET":"POST") ||
     !["start","resume","receipt"].includes(input.mode)||!uuid.test(input.requestId)||
     !["ASSIST","BORROW"].includes(input.kind)||request.headers.has("x-launch-token"))return msg(400,{error:"INVALID_FRIEND_REQUEST"});
  const launchToken=token.exec(request.headers.get("authorization")??"")?.[1];
  if(!launchToken)return msg(401,{error:"INVALID_LAUNCH_IDENTITY"});
  try{
   if(request.signal.aborted)return closed();
   const inv=await deps.open(request,{launchToken,requestId:input.requestId,kind:input.kind});
   const now=deps.now();
   if(!inv||inv.appId!==appId||inv.profile!=="fixed664-qa"||!uuid.test(inv.actorId)||
      inv.requestId!==input.requestId||inv.kind!==input.kind||!Number.isSafeInteger(now)||
      !Number.isSafeInteger(inv.sessionExpires)||!Number.isSafeInteger(inv.signedCoreProofExpires)||
      now>=Math.min(inv.sessionExpires,inv.signedCoreProofExpires)||!Array.isArray(inv.qaActors)||
      !inv.qaActors.includes(inv.actorId)||inv.qaActors.length>64||new Set(inv.qaActors).size!==inv.qaActors.length||
      inv.qaActors.some(x=>!uuid.test(x)||x==="27c600af-0d47-402f-bcb8-ad34679a2acc"||x==="8d4355a2-dd91-4392-b1f8-12b9ec52d4fc")||
      !await inv.checkPrivateScope())return closed();
   const actors=new Set(inv.qaActors),{actorId,requestId,kind}=inv;
   const requireLive=async()=>{
     if(request.signal.aborted||deps.now()>=Math.min(inv.sessionExpires,inv.signedCoreProofExpires)||!await inv.checkPrivateScope())
       throw new Error("FRIEND_BATCH_ATTEMPT_UNCONFIRMED");
   };
   const read=async(a:string,r:string)=>{
     if(a!==actorId||r!==requestId)throw new Error("FRIEND_BATCH_SUBJECT_MISMATCH");
     await requireLive();
     const x=await inv.journal.read(a,r);
     return x?checkPlan(x,inv,actors):null;
   };
   const saved=await read(actorId,requestId);
   if(saved?.receipt)return msg(200,safeResult(saved.receipt));
   if(input.mode!=="start"&&!saved)return msg(404,{error:"FRIEND_BATCH_NOT_FOUND"});
   if(input.mode==="receipt"){
     const {successful,skipped}=saved?.progress??{successful:0,skipped:0};
     if(!inv.peekSettledChildReceipt)return msg(200,safeResult({status:"pending",successful,skipped,pending:saved!.plan.targets.length-successful-skipped}));
     // This GET may bridge a lost parent checkpoint from durable child receipts,
     // but must not run native End, create a child, write progress or seal.
     const projection=await runBorrowAllPlan({actorId,requestId,savedPlan:saved!.plan,
       now:deps.now,progress:saved!.progress,receiptOnly:true,
       hasBudget:()=>!request.signal.aborted&&deps.now()<Math.min(now+5000,inv.sessionExpires,inv.signedCoreProofExpires),
       borrow:async()=>{throw Error("FRIEND_BATCH_READ_ONLY");},
       lookupReceipt:async a=>{await requireLive();if(a.actorId!==actorId||!actors.has(a.targetId))throw Error("FRIEND_BATCH_SUBJECT_MISMATCH");
         return inv.peekSettledChildReceipt!(a);
       }});
     // "complete" belongs only to an independently durable sealed parent.
     return msg(200,safeResult({...projection,status:projection.status==="complete"?"pending":projection.status}));
   }
   let proof:ReturnType<typeof verifyFriendBatchStageRoster>|undefined;
   const loadRoster=async()=>{
     await requireLive();
     const current=await (proof??=verifyFriendBatchStageRoster(actorId,inv.roster));
     if(current.friends.some(x=>!actors.has(x.id)))throw new Error("FRIEND_BATCH_SUBJECT_MISMATCH");
     return current;
   };
   // Below-threshold starts never create a plan; an existing durable receipt
   // still replays without consulting the changed roster.
   if(!saved) verifyFriendBatchUnlock(await loadRoster(),actorId,kind);
   const result=await runJournaledBorrowAll({
    actorId,requestId,kind,now:deps.now,loadRoster,
    journal:{...inv.journal,read,async putPlan(plan){
      await requireLive();
      checkPlan({plan,receipt:null},inv,actors);
      return checkPlan(await inv.journal.putPlan(plan),inv,actors);
    }},
    async lookupReceipt(a){await requireLive();if(a.actorId!==actorId||!actors.has(a.targetId))throw new Error("FRIEND_BATCH_SUBJECT_MISMATCH");return inv.readChildReceipt(a)},
    async borrow(a){
      await requireLive();
      if(a.actorId!==actorId||!actors.has(a.targetId))throw new Error("FRIEND_BATCH_SUBJECT_MISMATCH");
      await verifyFriendBatchUnlock(await loadRoster(),actorId,kind);
      return inv.mutateHeldChild(a,loadRoster);
    },
    hasBudget:()=>!request.signal.aborted&&deps.now()<Math.min(now+20000,inv.sessionExpires,inv.signedCoreProofExpires),
    runExclusive:fn=>inv.withBatchLock("farm-v2-candidate-friend-batch:"+actorId+":"+requestId,fn),
   });
   return msg(200,safeResult(result));
  }catch(error){
   const name=error instanceof Error?error.message:"";
   if(name==="REQUEST_ID_ACTION_MISMATCH")return msg(409,{error:name});
   if(name==="FRIEND_BATCH_LOCKED")return msg(409,{error:name});
   return msg(503,{error:"FRIEND_BATCH_ATTEMPT_UNCONFIRMED"});
  }
 };
}
