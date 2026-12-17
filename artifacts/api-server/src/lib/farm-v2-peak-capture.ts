import {sql} from "drizzle-orm";
import type {db} from "@workspace/db";
import {farmAuthorityContext} from "./farm-v2-authority-context";
type Tx=Pick<Parameters<Parameters<typeof db.transaction>[0]>[0],"execute">;
export const PEAK_CAPTURE_SOURCE_SHA="2867bc16641e92362c74ca75832f4d630b5cc015818411449e813ffe47c88f26";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const req=/^[A-Za-z0-9._:-]{1,120}$/;

/** Preserve the existing rank/capture and its separate activity start switch.
 * Invoke only inside an already-authorized source transaction after its new
 * state is written. The original function verifies both durable permits. */
export async function captureApprovedPeakSource(
 tx:Tx, scope:{userId:string;requestId:string},env:NodeJS.ProcessEnv=process.env,
){
 if(env.FARM_V2_PEAK_CAPTURE_SOURCE_ENABLED!=="1"||env.FARM_V2_PEAK_CAPTURE_SOURCE_SHA256!==PEAK_CAPTURE_SOURCE_SHA||
    !["production","preview"].includes(env.VERCEL_ENV??""))return "disabled" as const;
 const a=farmAuthorityContext.getStore();
 if(!a||a.userId!==scope.userId||!uuid.test(a.userId)||!uuid.test(a.operationId)||!req.test(scope.requestId)||
    a.participants!==undefined||a.targetQualification!==undefined)return "not_authorized" as const;
 const proof=await tx.execute(sql`
 select exists (
  select from pg_catalog.pg_proc p join pg_catalog.pg_roles r on r.rolname=current_user
  where p.oid=to_regprocedure('public.farm_v2_note_peak_state(uuid,text,text)')
   and session_user=current_user and current_user='farm_v2_runtime' and not(r.rolsuper or r.rolbypassrls)
   and p.proowner='postgres'::regrole and p.prosecdef and 'search_path=pg_catalog'=any(p.proconfig)
   and has_function_privilege(current_user,p.oid,'EXECUTE')
   and not has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('authenticated',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE')
   and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0)
   and encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=${PEAK_CAPTURE_SOURCE_SHA}
 ) and exists (
  select from public.farm_v2_authorization_attempt a
  where a.id=${a.operationId}::uuid and a.user_id=${scope.userId} and a.request_id=${scope.requestId} and a.state='OPEN'
   and (a.action in ('POST:/farm/v2/workshop','POST:/farm/v2/internal/effective-paid/reconcile')
     or a.action ~ '^POST:/farm/v2/lands/[1-6]/unlock$')
 ) as ready`);
 if(proof.rows.length!==1||proof.rows[0]?.ready!==true)return "not_authorized" as const;
 const result=await tx.execute(sql`select public.farm_v2_note_peak_state(${a.operationId}::uuid,${scope.userId},${scope.requestId}) as state`);
 const state=result.rows[0]?.state;
 if(result.rows.length!==1||(state!=="verified"&&state!=="paused"&&state!=="unclassified"&&state!=="unavailable"))
  throw new Error("FARM_PEAK_CAPTURE_UNCONFIRMED");
 return state;
}
