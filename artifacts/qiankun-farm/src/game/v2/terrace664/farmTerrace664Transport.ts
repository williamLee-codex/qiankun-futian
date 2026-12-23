import type { TalismanCode } from "./terrace664Spec";
import { parseTerraceEventIntent, terraceEventTerminalReceipt } from "./terrace664Transport.ts";
import type { TerraceEventIntent, TerraceTalismanIntent, TerracePendingTeamCreate, TerraceTransport } from "./terrace664Transport";

/**
 * Client binding for the 664 grid. The paths mirror the approved prototype
 * function names (`perform_tap`, `tian_mark_activate_at`, `tian_damage_use_at`,
 * 共工 and the three boards); they are only reachable while the deployment sets
 * FARM_V2_TERRACE_GRID_664_ENABLED, so no live request happens before the
 * server side is released.
 */
export const TERRACE_664_BASE = "farm/v2/terrace/grid";

type Scope = import("./terrace664Transport").TerraceMutationScope;
const terminal = new Set(["ok","daily_limit","weekly_closed","wrong_layer","slot_not_strikeable",
  "rock_required","no_obstacles","closed","no_eligible_fruit","layer_talisman_already_queued","weekly_limit","missing_item","insufficient_talisman",
  // 建隊加入 answers. `unconfirmed` is deliberately absent so a resent join
  // keeps its request id and the server can return the first receipt.
  "joined","already_member_or_used","team_limit","already_joined","weekly_team_limit","team_full","general_seats_full","unknown_team_week"]);

export const TERRACE_664_JOIN_PATH = "farm/v2/terrace/team/join";
export const TERRACE_664_MATCH_PATH = "farm/v2/terrace/team/match";
export const TERRACE_664_AUTO_PATH = "farm/v2/terrace/team/auto";
export const TERRACE_664_CREATE_PATH = "farm/v2/terrace/team/create";
export const TERRACE_664_EVENT_PATH = `${TERRACE_664_BASE}/event`;

export function terrace664PostPath(path:string) {
  return path===TERRACE_664_JOIN_PATH ||
    ["tap","talisman","talisman/damage","gonggong","event"].some(suffix=>path===`${TERRACE_664_BASE}/${suffix}`);
}
export function terrace664TerminalReceipt(result:unknown) {
  return Boolean(result && typeof result==="object" && terminal.has(String((result as {status?:unknown}).status)));
}

export function terrace664Transport(
  request: (path: string, method: "GET" | "POST", body?: unknown, originalRequestId?: string) => Promise<unknown>,
  newRequestId: () => string,
  pendingTeamCreate?: () => TerracePendingTeamCreate | undefined,
  pendingEvent?: () => Promise<TerraceEventIntent|null>,
  pendingTalisman?: () => Promise<TerraceTalismanIntent|null>,
  pendingGonggong?: () => Promise<Scope|null>,
): TerraceTransport {
  // One client instance is bound to its authenticated Farm session. Keep an
  // ambiguous command separate from every other team/week/layer/target.
  const pending = new Map<string,{id:string; flight?:Promise<unknown>}>();
  function send(path:string,key:string,body:object,offeredId:string,headerOnly=false) {
    let entry=pending.get(key);
    if(!entry) {
      if(pending.size>=128) return Promise.reject(new Error("FARM_TERRACE_PENDING_LIMIT"));
      let id=offeredId || newRequestId();
      if([...pending.values()].some(prior=>prior.id===id)) id=newRequestId();
      if([...pending.values()].some(prior=>prior.id===id)) return Promise.reject(new Error("FARM_TERRACE_REQUEST_ID_COLLISION"));
      entry={id};
      pending.set(key,entry);
    }
    if(entry.flight) return entry.flight;
    const record=entry;
    record.flight=Promise.resolve().then(()=>request(
      path,"POST",headerOnly ? body : {requestId:record.id,...body},record.id,
    )).then(result=>{
      if(path===TERRACE_664_EVENT_PATH ? terraceEventTerminalReceipt(result) : terrace664TerminalReceipt(result)) {
        pending.delete(key);
      }
      return result;
    }).finally(()=>{record.flight=undefined;});
    return record.flight;
  }
  function post(suffix:string,scope:Scope|undefined,body:object,offeredId:string) {
    const maxLayer = suffix === "gonggong" || suffix === "talisman" || suffix === "event" ? 13 : 12;
    if(!scope?.teamId || !scope.week || !Number.isInteger(scope.layer) ||
       scope.layer<1 || scope.layer>maxLayer || (suffix==="gonggong" && scope.layer!==13))
      return Promise.reject(new Error("FARM_TERRACE_SCOPE_REQUIRED"));
    const context={teamId:scope.teamId,week:scope.week,layer:scope.layer};
    return send(`${TERRACE_664_BASE}/${suffix}`,JSON.stringify([suffix,context,body]),{...body,scope:context},offeredId);
  }
  return {
    read: () => request(TERRACE_664_BASE, "GET"),
    fixedGrid: () => request(`${TERRACE_664_BASE}/fixed-grid`, "GET"),
    strike: ({ requestId, slot, auto,scope }) => post("tap",scope,{slot,auto},requestId),
    activate: ({ requestId, id,scope }) => post("talisman",scope,{id},requestId),
    useDamage: ({ requestId, id, slot,scope }) => post("talisman/damage",scope,{id,slot},requestId),
    gonggong: ({ requestId,scope }) => post("gonggong",scope,{},requestId),
    event: ({requestId,...intent}) => {
      const checked=parseTerraceEventIntent(intent);
      return post("event",checked.scope,{ambient:checked.ambient},requestId);
    },
    pendingEvent,
    talismanPanel:()=>request(`${TERRACE_664_BASE}/talisman`,"GET"),
    pendingTalisman,
    gonggongPanel:()=>request(`${TERRACE_664_BASE}/gonggong`,"GET"),
    pendingGonggong,
    join: ({ requestId, scope, teamId }) => {
      const id=(teamId??scope?.teamId)?.toLowerCase();
      if(!id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return Promise.reject(new Error("FARM_TERRACE_SCOPE_REQUIRED"));
      return send(TERRACE_664_JOIN_PATH,JSON.stringify(["team/join",id]),{teamId:id},requestId,true);
    },
    match: ({ requestId, scope }) => {
      if(!scope?.week) return Promise.reject(new Error("FARM_TERRACE_SCOPE_REQUIRED"));
      const context={week:scope.week};
      return send(TERRACE_664_MATCH_PATH,JSON.stringify(["team/match",context]),{scope:context},requestId);
    },
    pendingTeamCreate,
    createTeam: ({ requestId, name, badge }) => {
      const key = JSON.stringify(["team/create", requestId]);
      let entry = pending.get(key);
      if (!entry) {
        if (pending.size >= 128) return Promise.reject(new Error("FARM_TERRACE_PENDING_LIMIT"));
        entry = { id: requestId };
        pending.set(key, entry);
      }
      if (entry.flight) return entry.flight;
      const record = entry;
      // body 只有 name 與 badge；request id 由 request() 轉成 header。
      record.flight = Promise.resolve()
        .then(() => request(TERRACE_664_CREATE_PATH, "POST", {name, badge}, record.id))
        .then(out => { pending.delete(key); return out; },
              error => { pending.delete(key); throw error; });
      return record.flight;
    },
    autoStatus: ({ teamId, week }) => {
      const query = new URLSearchParams({ teamId, week }).toString();
      return request(`${TERRACE_664_AUTO_PATH}?${query}`, "GET");
    },
    autoToggle: ({ requestId, teamId, week, enabled }) =>
      send(TERRACE_664_AUTO_PATH, JSON.stringify(["team/auto", teamId, week, enabled]), {enabled, scope:{teamId, week}}, requestId),
    boards: () => request(`${TERRACE_664_BASE}/boards`, "GET"),
    quests: () => request(`${TERRACE_664_BASE}/quests`, "GET"),
  };
}

/** The only talismans with an approved effect may be spent from the map. */
export const TERRACE_664_SPENDABLE: readonly TalismanCode[] = ["T01", "T03", "T04", "T06", "T11", "T12"];
