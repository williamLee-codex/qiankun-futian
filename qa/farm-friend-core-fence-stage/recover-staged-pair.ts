import type { Pool } from "pg";
import { pool } from "@workspace/db";
import { fenceFarmAuthorization } from "../../artifacts/api-server/src/lib/farm-v2-reconciliation";
import { farmAuthorityLockKey } from "../../artifacts/api-server/src/lib/farm-v2-authority";
import { friendBatchChildId, type FriendBatchKind } from "../../artifacts/api-server/src/lib/farm-v2-borrow-all";

const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const refused = () => new Error("FARM_FRIEND_RECOVERY_EVIDENCE_REQUIRED");
const parked = () => new Error("FARM_FRIEND_RECOVERY_AWAITING_BOTH_ENDS");
type Half = { user: string; permit: string };

async function scope(source: Pool, expected: string) {
  const { rows: [row] } = await source.query("select host(inet_server_addr()) addr,current_database() db");
  if (row?.addr !== "127.0.0.1" || row.db !== expected) throw refused();
}

/** Private native QA only. No new operator route, no time-based release.
 * The only input is an already persisted claim ID. No principal comes from a browser. */
export async function recoverStagedFriendPair(input: {
  operationId: string; operator: string; evidence: string;
}, sources: {
  core: Pool; journal: Pool;
  // Test-only notification after the isolated, authenticated Core SQL commits.
  afterEnd?: (half: Readonly<Half>)=>Promise<void>;
}) {
  const { operationId, operator, evidence } = input;
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV ||
      process.env.FARM_V2_FRIEND_BATCH_RECOVERY_PROOF !== "1" || !id.test(operationId) ||
      typeof operator !== "string" || !operator.trim() || typeof evidence !== "string" || !evidence.trim()) throw refused();
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (pool.options.connectionString !== process.env.DATABASE_URL ||
      !["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1" ||
      !url.port || url.pathname !== "/farm_v2_friend_one_click" || url.search || url.hash) throw refused();
  await Promise.all([scope(pool,"farm_v2_friend_one_click"), scope(sources.core,"farm_core_friend_fence_stage"),
    scope(sources.journal,"farm_v2_friend_batch_stage")]);

  const { rows: [ref] } = await sources.core.query(`
    SELECT f.id::text, f.target_operation_id::text target_permit, f.actor_id::text actor, f.target_id::text target,
           f.request_id, f.kind, c.parent_id::text parent, c.day_start::text AS farm_day, c.member_threshold
    FROM farm_core_friend_fence_stage.claims c JOIN public.farm_v2_friend_operations f ON f.id=c.operation_id
    WHERE c.operation_id=$1::uuid`,[operationId]);
  if (!ref || ref.id !== operationId || ![ref.actor,ref.target,ref.target_permit,ref.parent].every(v=>typeof v==="string" && id.test(v)) ||
      ref.actor===ref.target || ref.target_permit===operationId ||
      !((ref.kind==="ASSIST" && ref.member_threshold===30) || (ref.kind==="BORROW" && ref.member_threshold===50))) throw refused();
  const kind = ref.kind as FriendBatchKind;
  const child = friendBatchChildId(ref.actor,ref.parent,ref.target,kind);
  const day = Number(ref.farm_day);
  if (!Number.isSafeInteger(day) || day < 0 || ref.request_id!==`farm-${kind.toLowerCase()}-all:${day}:${child}`) throw refused();
  const {rows:[planRow]}=await sources.journal.query(
    "select plan from farm_friend_batch_stage.batches where actor=$1::uuid and request_id=$2::uuid",[ref.actor,ref.parent]);
  const plan=planRow?.plan;
  if (!plan || plan.actorId!==ref.actor || plan.requestId!==ref.parent || plan.dayStart!==day ||
      (plan.kind??"BORROW")!==kind || !Array.isArray(plan.targets) ||
      !plan.targets.some((t:{targetId?:unknown;requestId?:unknown})=>t?.targetId===ref.target && t.requestId===child)) throw refused();

  const halves: Half[] = [{user:ref.actor,permit:operationId},{user:ref.target,permit:ref.target_permit}]
    .sort((a,b)=>a.user.localeCompare(b.user));
  const c=await pool.connect();
  let outcome: "replay" | "no-write";
  try {
    await c.query("BEGIN");
    // Same sorted actor/target keys as withFarmFriendAuthority. Original Farm
    // mutation's row-share guard must finish before these exact rows can change.
    for(const half of halves) await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[farmAuthorityLockKey(half.user)]);
    const {rows:attempts}=await c.query(`
      select id::text,user_id,request_id,action,state,core_settled_at
      from public.farm_v2_authorization_attempt where id=any($1::uuid[]) order by user_id for update`,
      [halves.map(h=>h.permit)]);
    if (attempts.length!==2 || attempts.some((v,i)=>
      v.id!==halves[i].permit || v.user_id!==halves[i].user || v.request_id!==ref.request_id ||
      v.action!==`FRIEND:${kind}` || !["OPEN","SETTLED","FENCED"].includes(v.state) ||
      (v.core_settled_at!==null && v.state==="OPEN"))) throw refused();
    await c.query(`
      update public.farm_v2_authorization_attempt set state='FENCED',settled_at=coalesce(settled_at,now())
      where id=any($1::uuid[]) and core_settled_at is null`,[halves.map(h=>h.permit)]);
    const {rows:[found]}=await c.query(`
      select action,transaction_state,response from public.farm_v2_mutation where user_id=$1 and request_id=$2`,
      [ref.actor,ref.request_id]);
    if (found && (found.action!==`FRIEND:${kind}:${ref.target}:AUTO` || found.transaction_state!=="COMPLETED" ||
        found.response?.oneClick!==true || typeof found.response.successful!=="boolean" || !Array.isArray(found.response.landIds) ||
        (found.response.successful ? found.response.landIds.length<1 || found.response.landIds.length>(kind==="ASSIST"?5:2)
          : found.response.landIds.length!==0) ||
        new Set(found.response.landIds).size!==found.response.landIds.length ||
        found.response.landIds.some((n:unknown)=>typeof n!=="number" || !Number.isInteger(n) || n<(kind==="ASSIST"?1:2) || n>5)))
      throw refused();
    outcome=found ? "replay" : "no-write";
    await c.query("COMMIT");
  } catch(e) {
    await c.query("ROLLBACK");
    throw e;
  } finally { c.release(); }

  // Do not acknowledge release until both original Core states and audit rows
  // can be re-read. Partial/network failure resumes the identical saved pair.
  for(const half of halves) {
    const {rows:[current]}=await pool.query(`
      select state,core_settled_at from public.farm_v2_authorization_attempt
      where id=$1::uuid and user_id=$2 and request_id=$3 and action=$4`,
      [half.permit,half.user,ref.request_id,`FRIEND:${kind}`]);
    if (!current || !["FENCED","SETTLED"].includes(current.state)) throw refused();
    if (current.core_settled_at) continue;
    await fenceFarmAuthorization({userId:half.user,operationId:half.permit,requestId:ref.request_id,
      caseId:"stage-friend:"+half.permit,actor:operator,evidence,apply:true},
      async (name,args)=>{
        if (name!=="farm_v2_end_paid_operation" || args.p_user_id!==half.user || args.p_operation_id!==half.permit)
          throw refused();
        const core=await sources.core.connect();
        try {
          await core.query("BEGIN; SET LOCAL ROLE service_role");
          await core.query("select public.farm_v2_end_paid_operation($1::uuid,$2::uuid)",[half.user,half.permit]);
          await core.query("COMMIT");
        } catch(error) {
          await core.query("ROLLBACK");
          throw error;
        } finally { core.release(); }
        await sources.afterEnd?.({...half});
      });
  }
  const {rows:[done]}=await sources.core.query(`
    select f.state,(select count(*)::int from public.farm_v2_paid_operations p where p.state='SETTLED'
      and ((p.id=f.id and p.user_id=f.actor_id) or (p.id=f.target_operation_id and p.user_id=f.target_id))) halves
    from public.farm_v2_friend_operations f where f.id=$1::uuid and f.actor_id=$2::uuid and
      f.target_id=$3::uuid and f.target_operation_id=$4::uuid and f.request_id=$5`,
    [operationId,ref.actor,ref.target,ref.target_permit,ref.request_id]);
  if (done?.state!=="SETTLED" || done.halves!==2) throw parked();
  return {state:"settled" as const,outcome};
}
