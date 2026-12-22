import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
import { isTerraceEventArtCode } from "./farm-v2-terrace-event-art-code";
import type { RequestHandler } from "express";
import { layerColumns } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Grid";
import { TERRACE_LAYERS } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";
import { parseTerraceSnapshot } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Transport";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Query = (sql: string, values: string[]) => Promise<{rows: Record<string, unknown>[]}>;
const HP = {soil:120,root:250,rock:400} as const;
const contract = `
SELECT coalesce((
  SELECT r.rolname='farm_v2_runtime' AND NOT r.rolsuper AND NOT r.rolbypassrls
    AND p.provolatile='s' AND p.prosecdef
    AND p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
    AND has_schema_privilege(current_user,n.oid,'USAGE')
    AND has_function_privilege(current_user,p.oid,'EXECUTE')
    AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl WHERE acl.grantee=0)
  FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
  JOIN pg_roles r ON r.rolname=current_user
  WHERE p.oid=to_regprocedure('farm_v2_terrace.read_grid_v1(uuid)')
),false) AS ready`;

function fields(value: unknown, allowed: readonly string[]) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every((name) => allowed.includes(name));
}
const safeList = (value: unknown, allowed: readonly string[]) =>
  Array.isArray(value) && value.every((item) => fields(item, allowed));

export function safeSnapshot(value: unknown, actor: string) {
  const basicOnly = value !== null && typeof value === "object" && "snapshot_kind" in value && value.snapshot_kind === "native_basic";
  const common = ["status","teamId","week","layer","cleared_layers","buzhou_open","slots","layers","quota","marks","breaks","harmony","seats"];
  if (!fields(value,basicOnly ? [...common,"snapshot_kind"] : [...common,"gonggong","effects","bag","events"])) return false;
  const raw = value as Record<string, unknown>;
  if (typeof raw.teamId !== "string" || !uuid.test(raw.teamId) ||
    !safeList(raw.slots, ["slot","row","col","material","barrier","cleared"]) ||
    (raw.layers !== undefined && !safeList(raw.layers, ["layer","cleared","remaining"])) ||
    !safeList(raw.seats, basicOnly ? ["seat","role","active"] : ["seat","occupant","role","power","active"]) ||
    (!basicOnly && (!safeList(raw.effects, ["id","name","remaining"]) ||
      !safeList(raw.events, ["at","tier","label","sprite_code","code","event_code","event_id"]) ||
      !fields(raw.gonggong, ["barrier","marks"]))) ||
    !fields(raw.quota, ["stamp_remaining","assist_remaining","remaining"])) return false;
  if(basicOnly && (!Array.isArray(raw.layers) || raw.layers.length!==12 ||
    !(raw.seats as Record<string,unknown>[]).every(s=>s.active===true && ["captain","vice_captain","supervisor","member"].includes(String(s.role))))) return false;
  for(const event of (basicOnly ? [] : raw.events) as Record<string,unknown>[]) {
    const codes=[event.sprite_code,event.code,event.event_code].filter(c=>c!==undefined);
    if((event.event_id!==undefined && (typeof event.event_id!=="string" || !uuid.test(event.event_id))) ||
       (codes.length>0 && (typeof codes[0]!=="string" || codes.some(c=>c!==codes[0]) ||
          typeof event.tier!=="number" || !isTerraceEventArtCode(event.tier,codes[0])))) return false;
  }
  const v = parseTerraceSnapshot(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.week) || v.layer < 1 || v.layer > 13 ||
    typeof raw.buzhou_open !== "boolean" || v.clearedLayers !== v.layer-1 ||
    v.buzhouOpen !== (v.layer === 13) || v.seats.length > 50 ||
    v.quota.stampRemaining > 3 || v.quota.assistRemaining > 3 ||
    v.quota.remaining !== v.quota.stampRemaining+v.quota.assistRemaining ||
    v.seats.some((s) => s.seat < 1 || s.seat > 50 || s.occupant === actor) ||
    new Set(v.seats.map(s=>s.seat)).size !== v.seats.length) return false;
  if (v.layers.length > 12 || new Set(v.layers.map(s=>s.layer)).size !== v.layers.length ||
    v.layers.some(s=>s.layer<1 || s.layer>12 || s.remaining>TERRACE_LAYERS[s.layer-1]!.barrier ||
      s.cleared!==(s.layer<v.layer) || (s.cleared && s.remaining!==0))) return false;
  const layerSize = TERRACE_LAYERS[v.layer-1]?.slots ?? 0;
  const cols=layerColumns(layerSize);
  if (v.slots.length !== layerSize ||
    new Set(v.slots.map(s=>s.row+":"+s.col)).size !== layerSize ||
    v.slots.some(s=>s.slot < 0 || s.slot >= layerSize || s.row!==Math.floor(s.slot/cols) || s.col!==s.slot%cols || s.barrier > HP[s.material] || s.cleared !== (s.barrier===0))) return false;
  return (raw.slots as {cleared?:unknown}[]).every(cell=>typeof cell.cleared==="boolean");
}

export function createFarmTerraceGridRead(enabled: () => boolean, query: Query): RequestHandler {
  return async (req,res) => {
    res.setHeader("Cache-Control","private, no-store");
    if (!enabled()) {res.status(404).json({error:"FARM_TERRACE_GRID_DISABLED"});return;}
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({error:"FARM_TERRACE_IDENTITY_REQUIRED"});return;
    }
    if (hasUnexpectedTerraceQuery(req) || (req.body != null && (!fields(req.body, []) || Object.keys(req.body).length !== 0))) {
      res.status(400).json({error:"INVALID_FARM_TERRACE_GRID_REQUEST"});return;
    }
    try {
      if ((await query(contract,[])).rows[0]?.ready === true) {
        const value = (await query("SELECT farm_v2_terrace.read_grid_v1($1::uuid) AS result",[actor])).rows[0]?.result;
        if (value && typeof value === "object" && "status" in value) {
          if (value.status === "not_member") {res.status(403).json({error:"FARM_TERRACE_MEMBERSHIP_REQUIRED"});return;}
          if (value.status === "team_selection_required") {res.status(409).json({error:"FARM_TERRACE_TEAM_SELECTION_REQUIRED"});return;}
          if (value.status === "weekly_closed") {res.status(409).json({error:"FARM_TERRACE_WEEKLY_CLOSED"});return;}
          if (value.status === "ok" && safeSnapshot(value,actor)) {res.json(value);return;}
        }
      }
    } catch { /* Never send database metadata, errors, or private actor records. */ }
    res.status(503).json({error:"FARM_TERRACE_GRID_NOT_READY"});
  };
}