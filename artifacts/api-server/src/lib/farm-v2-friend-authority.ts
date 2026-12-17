export type CandidateHeldGrantScope={actorId:string;targetId:string;kind:"ASSIST"|"BORROW";parentId:string;requestId:string;dayStart:number;operationId:string;targetOperationId:string;nonce:string};
export type CandidateHeldEndScope=Omit<CandidateHeldGrantScope,"nonce">&{launchToken:string};
export type CandidateAssetScope=Omit<CandidateHeldEndScope,"launchToken">;
export type CandidateRegisterChild=(client:{query(sql:string,params:unknown[]):Promise<{rows:unknown[]}>},claim:Readonly<CandidateAssetScope>)=>Promise<boolean>;
import { friendBatchChildId } from "./farm-v2-borrow-all";
import { farmV2PlatformFetch } from "./farm-v2-platform-fetch";
import { randomBytes, randomUUID } from "node:crypto";
import { farmAuthorityPool, farmAuthorityLockKey } from "./farm-v2-authority";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import {isCandidateFriendDatabase,type CandidateFriendDatabase} from "./farm-v2-friend-candidate-db";
import { farmV2OperationBridgeHeaders, farmV2PlatformConnection } from "./farm-v2-platform";
export async function withFarmFriendAuthority<T>(
  input: {
    userId: string;
    targetId: string;
    requestId: string;
    launchToken: string;
    kind: "BORROW" | "ASSIST";
    batch?: { parentId:string; dayStart:number };
    // Trusted server constructor only; never an HTTP/request field.
    candidate?:{ database:CandidateFriendDatabase; coreOrigin:string; live:()=>Promise<boolean>; scopedTransport?:typeof farmV2PlatformFetch; registerHeldChild?:CandidateRegisterChild; verifyHeldGrant:(scope:Readonly<CandidateHeldGrantScope>,raw:unknown)=>Promise<number|null>; settleHeldChild:(scope:Readonly<CandidateHeldEndScope>)=>Promise<boolean> };
  },
  run: (candidateHoldValidUntil?:number) => Promise<T>,
) {
  if (
    !/^[0-9a-f-]{36}$/i.test(input.targetId) ||
    input.userId === input.targetId ||
    !/^[A-Za-z0-9._:-]{1,120}$/.test(input.requestId)
  )
    throw new Error("INVALID_FRIEND_REQUEST");
  const batch=input.batch;
  const candidate=input.candidate;
  if(candidate && (!isCandidateFriendDatabase(candidate.database) || !batch || typeof candidate.settleHeldChild!=="function" || process.env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1!=="1" ||
      process.env.VERCEL_ENV!=="preview" || process.env.VERCEL_TARGET_ENV!=="fixed664-qa" ||
      process.env.VERCEL_PROJECT_ID!=="prj_yHLoOaazys2QKouxgRwWox4czYRy" ||
      process.env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1!=="0" ||
      process.env.FARM_V2_FRIEND_BATCH_OPERATOR_V1!=="0" || !await candidate.live()))
    throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
  const scopedRegister=candidate?.registerHeldChild;
  if(scopedRegister!==undefined&&typeof scopedRegister!=="function")throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
  if(batch && ((!candidate && process.env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1!=="1") ||
      (!candidate?.scopedTransport&&!process.env.FARM_V2_BRIDGE_SHARED_SECRET) ||
      !/^fvs1\.[A-Za-z0-9_-]{43}$/.test(input.launchToken) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(batch.parentId) ||
      !Number.isSafeInteger(batch.dayStart) || batch.dayStart<0 ||
      input.requestId!==`farm-${input.kind.toLowerCase()}-all:${batch.dayStart}:${friendBatchChildId(input.userId,batch.parentId,input.targetId,input.kind)}`))
    throw new Error("FARM_FRIEND_AUTHORITY_UNAVAILABLE");
  if(candidate&&!candidate.scopedTransport){
    const bridge=farmV2PlatformConnection();
    if(bridge.base.protocol!=="https:"||candidate.coreOrigin!==bridge.base.origin||
       bridge.sessionSecretHeader!=="x-farm-v2-shared-secret"||!bridge.sessionSecret)
      throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
  }
  const operationId = randomUUID(),
    targetOperationId = randomUUID(),
    participants = [
      { userId: input.userId, operationId },
      { userId: input.targetId, operationId: targetOperationId },
    ].sort((a, b) => a.userId.localeCompare(b.userId));
  const heldNonce=candidate?randomBytes(32).toString("base64url"):undefined;
  const client = await (candidate ? candidate.database.pool : farmAuthorityPool).connect();
  client.on("error", () => {});
  let registered = false;
  let batchMaySettle = false;
  async function call(phase: "begin" | "end") {
    const scoped=candidate?.scopedTransport;
    const platform=scoped?null:farmV2PlatformConnection();
    const base=platform?.base??new URL(candidate!.coreOrigin);
    const headers=platform?farmV2OperationBridgeHeaders(input.launchToken,platform.secret):{};
    if(batch && !scoped&&!headers["x-farm-v2-shared-secret"]) throw new Error("FARM_FRIEND_AUTHORITY_UNAVAILABLE");
    if(candidate && phase==="end")throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
    const heldBegin=batch && phase==="begin";
    if(candidate && (candidate.coreOrigin!==base.origin || base.protocol!=="https:" ||
       (phase==="begin" && !await candidate.live())))throw new Error("FARM_FRIEND_BATCH_CANDIDATE_CLOSED");
    const stem=candidate?"/api/replit/farm-v2/friends/fixed664-qa":"/api/replit/farm-v2/friends";
    const payload={launchToken:input.launchToken,targetId:input.targetId,requestId:input.requestId,kind:input.kind,
      operationId,targetOperationId,...(heldBegin?{parentId:batch.parentId,dayStart:batch.dayStart,...(heldNonce?{heldNonce}:{})}:{phase})};
    const response = await (scoped??farmV2PlatformFetch)(
      new URL(stem+(heldBegin?"/batch-authorization":"/authorization"), base),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(payload),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if(heldBegin && response.status===409){
      const denied=await response.json().catch(()=>null) as {error?:string}|null;
      if(denied?.error && ["FRIEND_BATCH_LOCKED","FARM_BATCH_MEMBERSHIP_BUSY","BORROW_ALL_FARM_DAY_ROLLED"].includes(denied.error)){
        // Core explicitly reports a rolled-back RPC. End can tombstone these exact IDs.
        if(!candidate)batchMaySettle=true;
        throw new Error(denied.error);
      }
    }
    if (!response.ok)
      throw new Error(
        response.status === 403
          ? "MUTUAL_FRIEND_REQUIRED"
          : "FARM_FRIEND_AUTHORITY_UNAVAILABLE",
      );
    const data = (await response.json()) as {
      candidateHoldValidUntil?:number;
      settled?: boolean;
      membership?: {held?: boolean; kind?:string; parentId?:string; dayStart?:number; required?:number};
      operationId?: string;
      targetOperationId?: string;
      effectivePaidCrystals?: number;
      targetPaidCrystals?: number;
    };
    if (phase === "end") {
      if (data.settled !== true)
        throw new Error("FARM_FRIEND_AUTHORITY_UNAVAILABLE");
      return data;
    }
    if (
      (heldBegin && (data.membership?.held!==true || data.membership.kind!==input.kind ||
        data.membership.parentId!==batch.parentId || data.membership.dayStart!==batch.dayStart ||
        data.membership.required!==(input.kind==="ASSIST"?30:50))) ||
      data.operationId !== operationId ||
      data.targetOperationId !== targetOperationId ||
      ![data.effectivePaidCrystals, data.targetPaidCrystals].every(
        (n) => Number.isSafeInteger(n) && n! >= 0 && n! <= 2147483647,
      )
    )
      throw new Error("INVALID_FRIEND_AUTHORIZATION");
    if(candidate && batch && heldNonce){
      const validUntil=await candidate.verifyHeldGrant({actorId:input.userId,targetId:input.targetId,kind:input.kind,
        parentId:batch.parentId,dayStart:batch.dayStart,requestId:input.requestId,operationId,targetOperationId,nonce:heldNonce},data);
      if(typeof validUntil!=="number"||!Number.isSafeInteger(validUntil)||validUntil<=Date.now())
        throw new Error("INVALID_FRIEND_AUTHORIZATION");
      return {...data,candidateHoldValidUntil:validUntil};
    }
    return data;
  }
  try {
    for (const p of participants)
      await client.query("select pg_advisory_lock(hashtextextended($1,0))", [
        farmAuthorityLockKey(p.userId),
      ]);
    if(batch&&!scopedRegister){
      const pending=await client.query(
        "SELECT 1 FROM farm_v2_authorization_attempt WHERE user_id=$1 AND request_id=$2 AND action=$3 AND core_settled_at IS NULL LIMIT 1",
        [input.userId,input.requestId,"FRIEND:"+input.kind]);
      if(pending.rowCount) throw new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
    }
    if(scopedRegister&&batch){
      if(!await scopedRegister(client,{actorId:input.userId,targetId:input.targetId,kind:input.kind,parentId:batch.parentId,
         requestId:input.requestId,dayStart:batch.dayStart,operationId,targetOperationId}))
        throw new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
    }else{
    if(batch) await client.query("BEGIN");
    try {
    await client.query(
      "INSERT INTO farm_v2_authorization_attempt(id,user_id,request_id,action,state) VALUES($1,$2,$5,$6,'OPEN'),($3,$4,$5,$6,'OPEN')",
      [
        operationId,
        input.userId,
        targetOperationId,
        input.targetId,
        input.requestId,
        "FRIEND:" + input.kind,
      ],
    );
    if(batch){
      await client.query(
        "INSERT INTO public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [operationId,targetOperationId,input.userId,input.targetId,batch.parentId,input.requestId,input.kind,batch.dayStart]);
      // Ambiguous local COMMIT never proceeds to Core. Recovery can use this exact pair if it committed.
      await client.query("COMMIT");
    }
    } catch(error) {
      if(batch) await client.query("ROLLBACK").catch(()=>{});
      throw error;
    }
    }
    registered = true;
    const grant = await call("begin");
    const result = await farmAuthorityContext.run(
      {
        operationId,
        userId: input.userId,
        qualification: grant.effectivePaidCrystals!,
        targetQualification: grant.targetPaidCrystals!,
        participants,
      },
      ()=>run(grant.candidateHoldValidUntil),
    );
    // A thrown domain result can mean COMMIT succeeded without an ACK. Keep
    // both permits and their exact journal for paired recovery in that case.
    batchMaySettle = true;
    return result;
  } finally {
    try {
      if (registered && (!batch || batchMaySettle)) {
        if(!scopedRegister)await client.query(
          "UPDATE farm_v2_authorization_attempt SET state='SETTLED',settled_at=now() WHERE id=ANY($1::uuid[]) AND state='OPEN'",
          [participants.map((p) => p.operationId)],
        );
        if(candidate && batch){
          const settled=await candidate.settleHeldChild(Object.freeze({
            actorId:input.userId,targetId:input.targetId,kind:input.kind,
            parentId:batch.parentId,dayStart:batch.dayStart,requestId:input.requestId,
            operationId,targetOperationId,launchToken:input.launchToken,
          }));
          if(settled!==true)throw new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
        }else{
          await call("end");
        }
        if(!scopedRegister)await client.query(
          "UPDATE farm_v2_authorization_attempt SET core_settled_at=now() WHERE id=ANY($1::uuid[])",
          [participants.map((p) => p.operationId)],
        );
      }
    } finally {
      client.release(true);
    }
  }
}
