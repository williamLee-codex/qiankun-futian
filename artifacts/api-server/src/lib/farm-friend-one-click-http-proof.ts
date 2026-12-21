import {Router,type RequestHandler} from "express";
import {eq,inArray,sql} from "drizzle-orm";
import {db,pool,farmV2LandTable,farmV2PlayerStateTable} from "@workspace/db";
import {requireFarmV2LaunchIdentity} from "../middlewares/farm-v2-launch-auth";
import {withFarmFriendAuthority} from "./farm-v2-friend-authority";
import {mutateFarmV2FriendOneClick} from "./farm-v2-friend-actions";
import {oneClickDailyLimit,verifiedOneClickCoreRoster} from "./farm-v2-friend-one-click-roster";
import {farmV2OperationBridgeHeaders,farmV2PlatformConnection} from "./farm-v2-platform";
import {farmV2PlatformFetch} from "./farm-v2-platform-fetch";
import {farmV2LandRowToEntity} from "./farm-v2-mappers";
import {oneClickLoopbackOnly,parseOneClickBody} from "./farm-friend-one-click-http-policy";
import {assertFriendInteractionEligible,createFriendInteractionState,rollFriendDailyLimits} from "../../../qiankun-farm/src/game/v2/friendInteractionRuntime";
import {selectOneClickBorrowLands} from "../../../qiankun-farm/src/game/v2/friendOneClickTransaction";
import {readVerifiedFarmFriendCapacity} from "../../../qiankun-farm/src/game/v2/friendsRosterViewerMetrics";
import {workshopState,type WorkshopWarehouse} from "../../../qiankun-farm/src/game/v2/workshopRuntime";

import {makeQaBorrowAllJournal,runJournaledBorrowAll} from "./farm-v2-borrow-all-journal";

import {type BatchChildAction,FriendBatchLocked,friendBatchThreshold,verifyFriendBatchUnlock} from "./farm-v2-borrow-all";
const batchChildPrefix={BORROW:"farm-borrow-all:",ASSIST:"farm-assist-all:"} as const;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const gate:RequestHandler=(req,res,next)=>{
 res.setHeader("Cache-Control","no-store");
 if(!oneClickLoopbackOnly(process.env,req.socket.remoteAddress)||pool.options?.connectionString!==process.env.DATABASE_URL){
  res.status(404).json({error:"FRIEND_ONE_CLICK_CLOSED"});return;
 }
 next();
};
async function isolatedDatabase() {
 const scope=await pool.query("select inet_server_addr()='127.0.0.1'::inet AND current_database()='farm_v2_friend_one_click' AS isolated");
 if(scope.rows[0]?.isolated!==true)throw new Error("FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY");
}
async function coreRoster(launchToken:string):Promise<unknown>{
 const {base,secret}=farmV2PlatformConnection();
 const response=await farmV2PlatformFetch(new URL("/api/replit/farm-v2/friends/roster-preview",base),{
  method:"POST",headers:{"content-type":"application/json",...farmV2OperationBridgeHeaders(launchToken,secret)},
  body:JSON.stringify({launchToken}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000),
 });
 if(!response.ok)throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
 return response.json();
}
function paidFields(raw:unknown) {
 const ids=new Map<string,boolean[]>();
 for(const item of (raw as {friends:{id:string;paidFields:unknown[]}[]}).friends){
  if(!Array.isArray(item.paidFields)||item.paidFields.length!==3||!item.paidFields.every(x=>typeof x==="boolean"))
   throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
  ids.set(item.id,item.paidFields as boolean[]);
 }
 return ids;
}
function farmerActive(entitled:boolean,raw:unknown){
 if(!entitled)return false;
 const f=raw as {enabledByLand?:Record<number,unknown>}|undefined;
 return [1,2,3,4,5,6].some(n=>f?.enabledByLand?.[n]===true);
}
const reasons=new Set(["TARGET_FARMER_ACTIVE","BORROW_DAILY_LIMIT","ASSIST_DAILY_LIMIT","BORROW_FRIEND_COOLDOWN","ASSIST_FRIEND_COOLDOWN","NO_VALID_BORROW_TARGET","NO_ASSISTABLE_CROPS","FARM_TALISMAN_PROTECTED","FRIEND_DAILY_LIMIT_UNVERIFIED","MUTUAL_FRIEND_REQUIRED","INVALID_FRIEND_REQUEST","REQUEST_ID_ACTION_MISMATCH","FARM_FRIEND_ONE_CLICK_DISPOSABLE_ONLY"]);
function failed(error:unknown,res:Parameters<RequestHandler>[1]){
 if(error instanceof FriendBatchLocked){
  res.status(403).json({error:"FRIEND_BATCH_LOCKED",effectiveFriendCount:error.effectiveFriendCount,required:error.required});return;
 }
 const raw=error instanceof Error?error.message:"";
 const code=reasons.has(raw)?raw:"FRIEND_PROOF_NOT_CONFIRMED";
 res.status(code==="INVALID_FRIEND_REQUEST"?400:code==="MUTUAL_FRIEND_REQUIRED"?403:code==="FRIEND_PROOF_NOT_CONFIRMED"?503:409).json({error:code});
}
function actorFrom(res:Parameters<RequestHandler>[1]){
 const actor:unknown=res.locals.authenticatedUserId;
 if(typeof actor!=="string"||!uuid.test(actor)||res.locals.authenticatedAppId!=="qiankun-futian")throw new Error("MUTUAL_FRIEND_REQUIRED");
 return actor;
}

function batchChildReceipt(value:unknown){
 const r=value as {oneClick?:unknown;successful?:unknown;landIds?:unknown}|null;
 if(!r||r.oneClick!==true||typeof r.successful!=="boolean"||!Array.isArray(r.landIds))
  throw new Error("FRIEND_PROOF_NOT_CONFIRMED");
 return {successful:r.successful,landIds:r.landIds as unknown as readonly number[]};
}


/**
 * This router is used exclusively by the disposable loopback proof runner.
 * No main router, published proxy or deployment registers it.
 */
export function createFarmFriendOneClickHttpProof(){
 const r=Router();
 r.all("/farm/v2/friends/one-click-proof",gate,requireFarmV2LaunchIdentity,async(req,res)=>{
  if(req.method!=="GET"||Object.keys(req.query).length){res.status(405).json({error:"INVALID_FRIEND_REQUEST"});return;}
  try{
   const actor=actorFrom(res); await isolatedDatabase();
   const raw=await coreRoster(res.locals.launchToken);
   const roster=verifiedOneClickCoreRoster(raw,actor), paid=paidFields(raw);
   const ids=roster.map(x=>x.id);
   const [owner,states,lands,wards]=await Promise.all([
    db.select().from(farmV2PlayerStateTable).where(eq(farmV2PlayerStateTable.userId,actor)),
    ids.length?db.select({id:farmV2PlayerStateTable.userId,farmer:farmV2PlayerStateTable.farmerState}).from(farmV2PlayerStateTable)
      .where(inArray(farmV2PlayerStateTable.userId,ids)):[],
    ids.length?db.select().from(farmV2LandTable).where(inArray(farmV2LandTable.userId,ids)):[],
    process.env.FARM_V2_TALISMAN_ENABLED==="1"&&ids.length?
      pool.query<{user_id:string}>("select user_id::text from public.farm_v2_talisman_protection where user_id::text=ANY($1::text[]) AND expires_at>statement_timestamp()",[ids]):{rows:[]},
   ]);
   if(!owner[0])throw new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
   const farmers=new Map(states.map(x=>[x.id,x.farmer])),dailyLimit=oneClickDailyLimit(roster,farmers);
   const now=Date.now();
   const state=rollFriendDailyLimits(workshopState(owner[0].warehouseState as WorkshopWarehouse).friendInteractions??createFriendInteractionState(now),now);
   const blocked=new Set(wards.rows.map(x=>x.user_id));
   const grouped=new Map<string,typeof lands>();
   for(const row of lands){const list=grouped.get(row.userId)??[];list.push(row);grouped.set(row.userId,list);}
   const friends=roster.map(({id,farmerEligible})=>{
    const active=farmerActive(farmerEligible,farmers.get(id));
    const access=paid.get(id)!;
    const eligible=(grouped.get(id)??[]).filter(x=>x.accessActive&&x.landId<=5&&
      (x.landId<4||access[x.landId-4])&&["MATURE","GROWING"].includes(x.lifecycle)).map(farmV2LandRowToEntity);
    function reason(kind:"BORROW"|"ASSIST"){
     try{
      assertFriendInteractionEligible({now,state,kind,friendUid:id,eligibility:{mutualFriends:true,targetFarmerActive:active},authoritativeDailyLimit:dailyLimit});
     }catch(error){const code=(error as Error).message;return reasons.has(code)?code:"FRIEND_DAILY_LIMIT_UNVERIFIED";}
     if(kind==="BORROW"){
      if(blocked.has(id))return "FARM_TALISMAN_PROTECTED";
      return selectOneClickBorrowLands(eligible,now).length?null:"NO_VALID_BORROW_TARGET";
     }
     return eligible.some(l=>l.plantedQuantity>0&&l.maturesAt!==null&&l.maturesAt<=now)?null:"NO_ASSISTABLE_CROPS";
    }
    return {id,farmerActive:active,borrowReason:reason("BORROW"),assistReason:reason("ASSIST")};
   });
   let social: {points:number;pointLimit:number}|null=null;
   if(process.env.FARM_V2_FRIEND_SOCIAL_PROOF==="1"){
    const capacity=readVerifiedFarmFriendCapacity(owner[0].warehouseState);
    if(capacity!==null){
     const snapshot=await pool.query<{points:number|null}>(
       "SELECT public.farm_v2_friend_today_points_proof($1::uuid) AS points",[actor]);
     const points=snapshot.rows[0]?.points;
     if(typeof points==="number")social={points,pointLimit:capacity*13};
    }
   }
   res.json({friends,borrowed:state.borrowSuccessCount,assisted:state.assistSuccessCount,dailyLimit,social,batchUnlock:{effectiveFriendCount:roster.length,required:friendBatchThreshold}});
  }catch(error){failed(error,res);}
 });
 r.all("/farm/v2/friends/:targetId/one-click-proof",gate,requireFarmV2LaunchIdentity,async(req,res)=>{
  if(req.method!=="POST"||Object.keys(req.query).length){res.status(405).json({error:"INVALID_FRIEND_REQUEST"});return;}
  try{
   const kind=parseOneClickBody(req.body),targetId=String(req.params.targetId).toLowerCase(),userId=actorFrom(res);
   const launchToken=String(res.locals.launchToken),requestId=String(req.header("x-request-id")??"");
   if(!uuid.test(targetId)||!requestId||Object.values(batchChildPrefix).some(prefix=>requestId.startsWith(prefix))||!(/^[A-Za-z0-9._:-]{1,120}$/).test(requestId))throw new Error("INVALID_FRIEND_REQUEST");
   await isolatedDatabase();
   const input={kind,targetId,userId,launchToken,requestId};
   const receipt=await withFarmFriendAuthority(input,()=>mutateFarmV2FriendOneClick(input,()=>coreRoster(launchToken)));
   // Use the saved native receipt, not a reread that can fail after a successful commit.
   if(!("oneClick" in receipt)||receipt.oneClick!==true||!Array.isArray(receipt.landIds))
     throw new Error("FRIEND_PROOF_NOT_CONFIRMED");
   res.json({successful:receipt.successful,kind,landIds:receipt.landIds});
  }catch(error){failed(error,res);}
 });
 for(const kind of ["BORROW","ASSIST"] as const)r.all("/farm/v2/friends/"+kind.toLowerCase()+"-all-proof",gate,requireFarmV2LaunchIdentity,async(req,res)=>{
  if(req.method!=="POST"||Object.keys(req.query).length){
   res.status(405).json({error:"INVALID_FRIEND_REQUEST"});return;
  }
  try{
   const actorId=actorFrom(res), requestId=req.header("x-request-id")??"";
   const body:unknown=req.body;
   if(!uuid.test(requestId)||!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length)
    throw new Error("INVALID_FRIEND_REQUEST");
   await isolatedDatabase();
   const launchToken=String(res.locals.launchToken);
   const loadRoster=async()=>verifyFriendBatchUnlock(await coreRoster(launchToken),actorId,kind);
   const childReceiptId=(day:number,id:string)=>batchChildPrefix[kind]+day+":"+id;
   const lookupReceipt=async({actorId:userId,targetId,requestId,expectedFarmDayStart}:BatchChildAction)=>{
      const childKey=childReceiptId(expectedFarmDayStart,requestId);
      const {rows:[row]}=await pool.query(
       "select action,response,transaction_state from public.farm_v2_mutation where user_id=$1 and request_id=$2",
       [userId,childKey],
      );
      if(!row||row.transaction_state!=="COMPLETED")return null;
      if(row.action!==`FRIEND:${kind}:${targetId}:AUTO`)throw new Error("FRIEND_PROOF_NOT_CONFIRMED");
      return batchChildReceipt(row.response);
     };
   const stopAt=performance.now()+20000;
   const result=await runJournaledBorrowAll({
    actorId,requestId,kind,now:Date.now,loadRoster,lookupReceipt,hasBudget:()=>performance.now()<stopAt,
    async runExclusive(run){
     // Batch-local, not the actor or game locks used by the existing farm transaction.
     const lock=await pool.connect();
     try{
      const {rows}=await lock.query("select pg_try_advisory_lock(hashtextextended($1,0)) as acquired",
       ["farm-v2-friend-batch-proof:"+actorId+":"+requestId]);
      return rows[0]?.acquired===true?await run():null;
     }finally{lock.release(true);}
    },
    journal:makeQaBorrowAllJournal((statement,values)=>pool.query(statement,[...values])),
    async borrow(action){
     const {actorId:userId,targetId,requestId,expectedFarmDayStart}=action;
     const childKey=childReceiptId(expectedFarmDayStart,requestId);
     const input={kind,userId,targetId,requestId:childKey,expectedFarmDayStart,launchToken};
     // Reading an exact committed receipt is not a new action and needs no remote grant.
     // Every new action must still obtain both existing Core permits.
     const replay=await lookupReceipt(action);
     if(replay)return replay;
     try{
      return batchChildReceipt(await withFarmFriendAuthority(input,
       ()=>mutateFarmV2FriendOneClick(input,loadRoster)));
     }catch(error){
      // A concurrent retry can commit before this request's permit is denied.
      if(error instanceof Error&&error.message==="MUTUAL_FRIEND_REQUIRED"){
       const committed=await lookupReceipt(action);
       if(committed)return committed;
       await loadRoster();
      }
      throw error;
     }
    },
   });
   res.json({...result,failed:0});
  }catch(error){failed(error,res);}
 });

 return r;
}
