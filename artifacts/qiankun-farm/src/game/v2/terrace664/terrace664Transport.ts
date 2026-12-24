import type { TerraceSlot } from "./terrace664Grid";
import type { TalismanCode } from "./terrace664Spec";

export type TerraceEffect = { id: TalismanCode; name: string; remaining: number };

export type TerraceSeat = {
  seat: number;
  occupant: string;
  role: string;
  power: number | null;
  powerPreview?: {min:number;max:number;qualificationAsOf:string;fresh:boolean};
  active: boolean;
};

export type TerraceQuota = {
  /** Mark strikes left today on this seat. */
  stampRemaining: number;
  /** Assist strikes left today on this seat. */
  assistRemaining: number;
  /** Total strikes left today. */
  remaining: number;
};

export type TerraceGonggong = { barrier: number; marks: number };

export type TerraceLayerSummary = {
  layer: number;
  cleared: boolean;
  remaining: number;
};

export type TerraceEventLog = {
  code?: string;
  tier: 0 | 1 | 2 | 3 | 4;
  at: number;
  label: string;
};

/**
 * Everything the map renders. The server owns the sealed layout, the damage and
 * the marks; this snapshot is only ever read, never recomputed on the client.
 */
export type TerraceMutationScope = { teamId: string; week: string; layer: number };

export type TerraceAmbient = "ambient-01" | "ambient-02" | "ambient-03" | "ambient-04" | "ambient-05" | "ambient-06";
export type TerraceEventIntent = { scope: TerraceMutationScope; ambient: TerraceAmbient };
export type TerraceEventOutcome =
  | { status: "none"; remaining: number }
  | { status: "ok"; remaining: number; event: { id: string; tier: 1 | 2 | 3 | 4; code: string; at: number; label: string } }
  | { status: "daily_limit" | "weekly_closed" | "wrong_layer" };

export function parseTerraceEventIntent(value: unknown): TerraceEventIntent {
  const raw=object(value), scope=object(raw.scope);
  if (Object.keys(raw).length!==2 || Object.keys(scope).length!==3 ||
      typeof raw.ambient!=="string" || !/^ambient-0[1-6]$/.test(raw.ambient) ||
      typeof scope.teamId!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(scope.teamId) ||
      typeof scope.week!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(scope.week) ||
      !Number.isInteger(scope.layer) || Number(scope.layer)<1 || Number(scope.layer)>13) {
    throw new Error("INVALID_TERRACE_EVENT_INTENT");
  }
  return { ambient:raw.ambient as TerraceAmbient,scope:{teamId:scope.teamId,week:scope.week,layer:Number(scope.layer)} };
}

export function parseTerraceEventOutcome(value: unknown): TerraceEventOutcome {
  const raw=object(value);
  if ((raw.status==="daily_limit" || raw.status==="weekly_closed" || raw.status==="wrong_layer") && Object.keys(raw).length===1) return {status:raw.status};
  const remaining=count(raw.remaining);
  if (remaining>2) throw new Error("INVALID_TERRACE_EVENT_REMAINING");
  if (raw.status==="none" && Object.keys(raw).length===2) return {status:"none",remaining};
  if (raw.status!=="ok" || Object.keys(raw).length!==3) throw new Error("INVALID_TERRACE_EVENT_RECEIPT");
  const event=object(raw.event),tier=count(event.tier),code=text(event.sprite_code);
  const prefixes=["initial","resonance","manifest","descent"];
  if (Object.keys(event).length!==5 || tier<1 || tier>4 || !new RegExp("^"+prefixes[tier-1]+"-0[1-6]$").test(code) ||
      typeof event.event_id!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(event.event_id) ||
      count(event.at)===0 || !text(event.label)) throw new Error("INVALID_TERRACE_EVENT_RECEIPT");
  return {status:"ok",remaining,event:{id:event.event_id,tier:tier as 1|2|3|4,code,at:Number(event.at),label:text(event.label)}};
}

export function terraceEventTerminalReceipt(value:unknown):boolean {
  try { parseTerraceEventOutcome(value); return true; } catch { return false; }
}

export type TerraceSnapshot = {
  basicOnly?: true;
  teamId?: string;
  teamName?: string;
  week: string;
  layer: number;
  buzhouOpen: boolean;
  clearedLayers: number;
  slots: readonly TerraceSlot[];
  /** Optional per-layer record so the map can browse layers without re-cutting the grid. */
  layers: readonly TerraceLayerSummary[];
  quota: TerraceQuota;
  marks: number;
  breaks: number;
  harmony: number;
  gonggong: TerraceGonggong;
  effects: readonly TerraceEffect[];
  bag: Partial<Record<TalismanCode, number>>;
  seats: readonly TerraceSeat[];
  events: readonly TerraceEventLog[];
};

export type TerraceStrikeOutcome = {
  status: "ok" | "daily_limit" | "weekly_closed" | "wrong_layer" | "slot_not_strikeable" | "unconfirmed";
  slot: number | null;
  kind: "mark" | "assist" | "auto" | null;
  damage: number;
  barrierLeft: number;
  cleared: boolean;
  marks: number;
  quota: TerraceQuota;
  event: TerraceEventLog | null;
};

export type TerraceDamageOutcome = {
  status: "ok" | "rock_required" | "no_obstacles" | "wrong_layer" | "unconfirmed";
  targets: readonly { slot: number; damage: number; barrierLeft: number; cleared: boolean }[];
  marks: number;
};

export type TerraceGonggongOutcome = {
  status: "ok" | "daily_limit" | "closed" | "unconfirmed";
  damage: number;
  marks: number;
};

export type TerraceBoardsSnapshot = {
  awaitingEpoch?: { week: string; availableFrom: string };
  harmony: readonly { rank: number; player: string; team: string; value: number }[];
  craft: readonly { rank: number; player: string; team: string; value: number }[];
  breach: readonly { rank: number; player: string; team: string; value: number }[];
};

export type TerraceQuestLine = {
  code: string;
  label: string;
  progress: number;
  target: number;
  claimed: boolean;
};

export type TerraceQuests = {
  treasureHunt: readonly TerraceQuestLine[];
  medals: readonly (TerraceQuestLine & { earned: boolean })[];
};

export type TerracePendingTeamCreate = { requestId: string; name: string; badge: number };

export type TerraceTalismanIntent = { scope: TerraceMutationScope; id: TalismanCode; slot?: number | null };
export type TerraceTalismanPanel = TerraceMutationScope & { bag: Partial<Record<TalismanCode,number>>; effects: TerraceEffect[] };

export type TerraceGonggongPanel=TerraceMutationScope & {open:boolean;remaining:number};
export type TerraceTransport = {
  gonggongPanel?():Promise<unknown>;
  pendingGonggong?():Promise<TerraceMutationScope|null>;
  talismanPanel?():Promise<unknown>;
  pendingTalisman?():Promise<TerraceTalismanIntent|null>;
  read(): Promise<unknown>;
  /**
   * Read-only authoritative terrain for the team's current layer. Absent when
   * the deployment has not mounted `GET farm/v2/terrace/fixed-grid`.
   */
  fixedGrid?(): Promise<unknown>;
  strike(input: { requestId: string; scope?: TerraceMutationScope; slot: number | null; auto: boolean }): Promise<unknown>;
  activate(input: { requestId: string; scope?: TerraceMutationScope; id: TalismanCode }): Promise<unknown>;
  useDamage(input: { requestId: string; scope?: TerraceMutationScope; id: "T04" | "T06"; slot: number | null }): Promise<unknown>;
  gonggong(input: { requestId: string; scope?: TerraceMutationScope }): Promise<unknown>;
  /** Event remains optional until the authoritative capability is open. */
  event?(input: TerraceEventIntent & {requestId:string}):Promise<unknown>;
  pendingEvent?():Promise<TerraceEventIntent|null>;
  /**
   * Take an empty seat on the team's current week. Absent until the deployment
   * mounts the attested join authority, so the panel can tell the player the
   * truth instead of offering a button that cannot work.
   */
  join?(input: { requestId: string; scope?: TerraceMutationScope; teamId?: string }): Promise<unknown>;
  /** Random team match. Same request-id and scope rules as join. */
  match?(input: { requestId: string; scope?: TerraceMutationScope }): Promise<unknown>;
  /** 自動開荒 status and switch. The switch is a mutation and keeps a request id. */
  autoStatus?(input: { teamId: string; week: string }): Promise<unknown>;
  autoToggle?(input: { requestId: string; teamId: string; week: string; enabled: boolean }): Promise<unknown>;
  /** 建隊：body 恰為 name 與 badge，request id 只走 header。 */
  createTeam?(input: TerracePendingTeamCreate): Promise<unknown>;
  pendingTeamCreate?(): TerracePendingTeamCreate | undefined;
  boards(): Promise<unknown>;
  quests(): Promise<unknown>;
};

const MATERIALS = new Set(["soil", "root", "rock"]);
const TALISMAN_IDS = new Set(["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11", "T12"]);

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_TERRACE_PAYLOAD");
  return value as Record<string, unknown>;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("INVALID_TERRACE_COUNT");
  return value;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("INVALID_TERRACE_TEXT");
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("INVALID_TERRACE_LIST");
  return value;
}

function quota(value: unknown): TerraceQuota {
  const source = object(value);
  return {
    stampRemaining: count(source.stamp_remaining),
    assistRemaining: count(source.assist_remaining),
    remaining: count(source.remaining),
  };
}

function slots(value: unknown): TerraceSlot[] {
  const seen = new Set<number>();
  return list(value).map((entry) => {
    const cell = object(entry);
    const slot = count(cell.slot);
    if (seen.has(slot)) throw new Error("DUPLICATE_TERRACE_SLOT");
    seen.add(slot);
    const material = text(cell.material);
    if (!MATERIALS.has(material)) throw new Error("INVALID_TERRACE_MATERIAL");
    return {
      slot,
      row: count(cell.row),
      col: count(cell.col),
      material: material as TerraceSlot["material"],
      barrier: count(cell.barrier),
      cleared: cell.cleared === true,
    };
  });
}

function effects(value: unknown): TerraceEffect[] {
  return list(value).map((entry) => {
    const effect = object(entry);
    const id = text(effect.id);
    if (!TALISMAN_IDS.has(id)) throw new Error("UNKNOWN_TERRACE_EFFECT");
    return { id: id as TalismanCode, name: text(effect.name), remaining: count(effect.remaining) };
  });
}

export function parseTerraceTalismanIntent(value:unknown): TerraceTalismanIntent {
  const raw=object(value), scope=object(raw.scope), id=text(raw.id);
  const checked=parseTerraceEventIntent({ambient:"ambient-01",scope}).scope;
  if (!TALISMAN_IDS.has(id) || (checked.layer===13 && !["T01","T02","T03","T11","T12"].includes(id))) throw new Error("INVALID_TALISMAN_INTENT");
  if (id==="T04" ? !Number.isSafeInteger(raw.slot) || Number(raw.slot)<0 :
      id==="T06" ? raw.slot!==null : raw.slot!==undefined) throw new Error("INVALID_TALISMAN_TARGET");
  return {scope:checked,id:id as TalismanCode,...(raw.slot===undefined?{}:{slot:raw.slot as number|null})};
}
export function parseTerraceTalismanPanel(value:unknown):TerraceTalismanPanel {
  const raw=object(value);
  if(raw.status!=="ok") throw new Error("TALISMAN_PANEL_UNAVAILABLE");
  const scope=parseTerraceEventIntent({ambient:"ambient-01",scope:{teamId:raw.teamId,week:raw.week,layer:raw.layer}}).scope;
  const bag:TerraceTalismanPanel["bag"]={};
  for(const [id,qty] of Object.entries(object(raw.bag))) {
    if(!TALISMAN_IDS.has(id)) throw new Error("INVALID_TALISMAN_BAG");
    bag[id as TalismanCode]=count(qty);
  }
  const active=effects(raw.effects);
  if(scope.layer===13&&active.some(effect=>!["T01","T02","T03","T11","T12"].includes(effect.id)))
    throw Error("INVALID_STAGE13_TALISMAN_EFFECT");
  return {...scope,bag,effects:active};
}
const TALISMAN_REFUSALS=["weekly_closed","wrong_layer","daily_limit","closed","no_eligible_fruit","layer_talisman_already_queued","weekly_limit","rock_required","no_obstacles","slot_not_strikeable","missing_item","insufficient_talisman","mountain_not_eligible","membership_required","stale_week","invalid_input","identity_required","missing_talisman"];
export function parseTerraceTalismanReceipt(value:unknown,intent:TerraceTalismanIntent) {
  const raw=object(value),status=text(raw.status);
  if(TALISMAN_REFUSALS.includes(status)) return {status};
  if(status!=="ok") throw new Error("TALISMAN_RECEIPT_UNCONFIRMED");
  if(intent.id==="T04" || intent.id==="T06") {
    const targets=list(raw.targets).map(entry=>{
      const row=object(entry);
      const slot=count(row.slot),damage=count(row.damage),barrierLeft=count(row.barrier_left);
      if(damage<1 || typeof row.cleared!=="boolean" || row.cleared!==(barrierLeft===0))
        throw new Error("INVALID_TALISMAN_DAMAGE_RECEIPT");
      return {slot,damage,barrierLeft,cleared:row.cleared};
    });
    if(targets.length<1 || targets.length>(intent.id==="T04"?1:3) ||
       new Set(targets.map(row=>row.slot)).size!==targets.length ||
       (intent.id==="T04"&&targets[0].slot!==intent.slot))
      throw new Error("INVALID_TALISMAN_DAMAGE_RECEIPT");
    if(raw.marks!==0)throw new Error("INVALID_TALISMAN_DAMAGE_RECEIPT");
    if(raw.damage!==undefined&&count(raw.damage)!==targets.reduce((sum,row)=>sum+row.damage,0))
      throw new Error("INVALID_TALISMAN_DAMAGE_RECEIPT");
    return {status,targets};
  }
  if(["T07","T08","T09","T10"].includes(intent.id)) {
    if(raw.activation!=="queued" || raw.layer!==intent.scope.layer) throw new Error("INVALID_TALISMAN_QUEUE");
    return {status,activation:"queued" as const};
  }
  return {status};
}

function terraceDisplayName(v:unknown):string|undefined {
  return typeof v==="string"&&v.trim()===v&&v.length>=1&&v.length<=120&&!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)&&!/[\u0000-\u001f\u007f@]/.test(v)?v:undefined;
}
function seats(value: unknown, basicOnly = false): TerraceSeat[] {
  return list(value).map((entry) => {
    const seat = object(entry);
    const preview=basicOnly && seat.power_preview && typeof seat.power_preview==="object" && !Array.isArray(seat.power_preview) ? object(seat.power_preview):null;
    const powerPreview=preview&&Object.keys(preview).sort().join(",")==="fresh,max,min,qualification_as_of"&&typeof preview.min==="number"&&typeof preview.max==="number"&&Number.isSafeInteger(preview.min)&&Number.isSafeInteger(preview.max)&&preview.min>=30&&preview.max<=157&&preview.min<=preview.max&&typeof preview.fresh==="boolean"&&typeof preview.qualification_as_of==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(preview.qualification_as_of)&&Number.isFinite(Date.parse(preview.qualification_as_of))&&new Date(preview.qualification_as_of).toISOString().replace(".000Z","Z")===preview.qualification_as_of?{min:preview.min,max:preview.max,qualificationAsOf:preview.qualification_as_of,fresh:preview.fresh}:undefined;
    return {
      ...(powerPreview ? {powerPreview}: {}),
      seat: count(seat.seat),
      occupant: basicOnly ? (terraceDisplayName(seat.display_name)??"已入席") : text(seat.occupant),
      role: text(seat.role),
      power: basicOnly ? null : count(seat.power),
      active: seat.active === true,
    };
  });
}

function events(value: unknown): TerraceEventLog[] {
  return list(value).map((entry) => {
    const event = object(entry);
    const tier = count(event.tier);
    if (tier > 4) throw new Error("INVALID_TERRACE_TIER");
    const code = event.sprite_code ?? event.code ?? event.event_code;
    return { tier: tier as 0 | 1 | 2 | 3 | 4, at: count(event.at), label: text(event.label),
      ...(code == null ? {} : { code: typeof code === "string" ? code : "" }) };
  });
}

export function parseTerraceSnapshot(value: unknown): TerraceSnapshot {
  const source = object(value);
  if (source.status !== undefined && source.status !== "ok") throw new Error("TERRACE_UNAVAILABLE");
  const basicOnly = source.snapshot_kind === "native_basic";
  if (source.snapshot_kind !== undefined && !basicOnly) throw new Error("INVALID_TERRACE_SNAPSHOT_KIND");
  const bag = object(basicOnly ? {} : source.bag ?? {});
  const bagOut: Partial<Record<TalismanCode, number>> = {};
  for (const [key, raw] of Object.entries(bag)) {
    if (!TALISMAN_IDS.has(key)) throw new Error("UNKNOWN_TERRACE_BAG_ITEM");
    bagOut[key as TalismanCode] = count(raw);
  }
  const gonggong = basicOnly ? null : object(source.gonggong);
  return {
    ...(basicOnly ? {basicOnly: true as const} : {}),
    ...(source.teamId===undefined ? {} : {teamId:text(source.teamId)}),
    ...(basicOnly&&terraceDisplayName(source.team_name) ? {teamName:terraceDisplayName(source.team_name)} : {}),
    week: text(source.week),
    layer: count(source.layer),
    buzhouOpen: source.buzhou_open === true,
    clearedLayers: count(source.cleared_layers),
    slots: slots(source.slots),
    layers: source.layers === undefined ? [] : list(source.layers).map((entry) => {
      const row = object(entry);
      return { layer: count(row.layer), cleared: row.cleared === true, remaining: count(row.remaining) };
    }),
    quota: quota(source.quota),
    marks: count(source.marks),
    breaks: count(source.breaks),
    harmony: count(source.harmony),
    gonggong: gonggong ? { barrier: count(gonggong.barrier), marks: count(gonggong.marks) } : {barrier:0,marks:0},
    effects: basicOnly ? [] : effects(source.effects),
    bag: bagOut,
    seats: seats(source.seats,basicOnly),
    events: basicOnly ? [] : events(source.events),
  };
}

export function parseStrikeOutcome(value: unknown): TerraceStrikeOutcome {
  const source = object(value);
  const status = text(source.status);
  const allowed = ["ok", "daily_limit", "weekly_closed", "wrong_layer", "slot_not_strikeable", "unconfirmed"];
  if (!allowed.includes(status)) throw new Error("UNKNOWN_TERRACE_STRIKE_STATUS");
  if (status !== "ok") {
    return { status: status as TerraceStrikeOutcome["status"], slot: null, kind: null, damage: 0, barrierLeft: 0, cleared: false, marks: 0, quota: { stampRemaining: 0, assistRemaining: 0, remaining: 0 }, event: null };
  }
  const kind = text(source.kind);
  if (!["mark", "assist", "auto"].includes(kind)) throw new Error("UNKNOWN_TERRACE_STRIKE_KIND");
  const event = source.event === null || source.event === undefined ? null : events([source.event])[0];
  return {
    status: "ok",
    slot: source.slot === null || source.slot === undefined ? null : count(source.slot),
    kind: kind as "mark" | "assist" | "auto",
    damage: count(source.damage),
    barrierLeft: count(source.barrier_left),
    cleared: source.cleared === true,
    marks: count(source.marks),
    quota: quota(source.quota),
    event,
  };
}

export type TerraceJoinOutcome = {
  status: "ok" | "already_joined" | "weekly_closed" | "weekly_team_limit" | "team_full" | "general_seats_full" | "unknown_team_week" | "unconfirmed";
  seat: number | null;
  notice: string;
};

const JOIN_STATUSES = ["ok", "already_joined", "weekly_closed", "weekly_team_limit", "team_full", "general_seats_full", "unknown_team_week", "unconfirmed"] as const;

export function parseJoinOutcome(value: unknown): TerraceJoinOutcome {
  const source = object(value);
  const status = text(source.status);
  if (!(JOIN_STATUSES as readonly string[]).includes(status)) throw new Error("UNKNOWN_TERRACE_JOIN_STATUS");
  const seat = source.seat === null || source.seat === undefined ? null : count(source.seat);
  const notice = typeof source.notice === "string" ? source.notice : "";
  return { status: status as TerraceJoinOutcome["status"], seat, notice };
}

export function parseDamageOutcome(value: unknown): TerraceDamageOutcome {
  const source = object(value);
  const status = text(source.status);
  if (!["ok", "rock_required", "no_obstacles", "wrong_layer", "unconfirmed"].includes(status)) {
    throw new Error("UNKNOWN_TERRACE_DAMAGE_STATUS");
  }
  if (status !== "ok") return { status: status as TerraceDamageOutcome["status"], targets: [], marks: 0 };
  return {
    status: "ok",
    targets: list(source.targets).map((entry) => {
      const target = object(entry);
      return {
        slot: count(target.slot),
        damage: count(target.damage),
        barrierLeft: count(target.barrier_left),
        cleared: target.cleared === true,
      };
    }),
    marks: count(source.marks),
  };
}

export function parseGonggongScope(value:unknown):TerraceMutationScope {
 const raw=object(value);
 const scope=parseTerraceEventIntent({ambient:"ambient-01",scope:raw}).scope;
 if(scope.layer!==13)throw Error("INVALID_GONGGONG_SCOPE");
 return scope;
}
export function parseGonggongPanel(value:unknown):TerraceGonggongPanel{
 const raw=object(value);
 if(raw.status!=="ok"||typeof raw.open!=="boolean")throw Error("GONGGONG_PANEL_UNAVAILABLE");
 const scope=parseGonggongScope({teamId:raw.teamId,week:raw.week,layer:raw.layer});
 const remaining=count(raw.remaining);
 if(remaining>3)throw Error("INVALID_GONGGONG_QUOTA");
 return {...scope,open:raw.open,remaining};
}
export function parseNativeGonggongReceipt(value:unknown):TerraceGonggongOutcome{
 const raw=object(value);
 const outcome=parseGonggongOutcome(raw);
 if(outcome.status==="unconfirmed" ||
    (outcome.status==="ok"&&(outcome.damage<30||outcome.damage>314||outcome.marks<1||outcome.marks>5)))
    throw Error("GONGGONG_RECEIPT_UNCONFIRMED");
 return outcome;
}

export function parseGonggongOutcome(value: unknown): TerraceGonggongOutcome {
  const source = object(value);
  const status = text(source.status);
  if (!["ok", "daily_limit", "closed", "unconfirmed"].includes(status)) throw new Error("UNKNOWN_GONGGONG_STATUS");
  if (status !== "ok") return { status: status as TerraceGonggongOutcome["status"], damage: 0, marks: 0 };
  return {
    status: "ok",
    damage: count(source.damage),
    marks: count(source.marks),
  };
}

function boardRows(value: unknown): TerraceBoardsSnapshot["harmony"] {
  return list(value).map((entry) => {
    const row = object(entry);
    return { rank: count(row.rank), player: text(row.player), team: text(row.team), value: count(row.value) };
  });
}

export function parseBoards(value: unknown): TerraceBoardsSnapshot {
  const source = object(value);
  if(source.status === "awaiting_epoch") {
    const week=source.week, availableFrom=source.available_from;
    const valid=(d:unknown):d is string=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(Object.keys(source).sort().join(",")!=="available_from,status,week"||!valid(week)||!valid(availableFrom)||availableFrom<=week)throw Error("TERRACE_BOARD_EPOCH_FORMAT");
    return {awaitingEpoch:{week,availableFrom},harmony:[],craft:[],breach:[]};
  }
  if(source.status!==undefined||![source.harmony,source.craft,source.breach].every(Array.isArray))throw Error("TERRACE_BOARD_FORMAT");
  return {
    harmony: boardRows(source.harmony),
    craft: boardRows(source.craft),
    breach: boardRows(source.breach),
  };
}

function questLines(value: unknown): TerraceQuestLine[] {
  return list(value).map((entry) => {
    const quest = object(entry);
    return {
      code: text(quest.code),
      label: text(quest.label),
      progress: count(quest.progress),
      target: count(quest.target),
      claimed: quest.claimed === true,
    };
  });
}

export function parseQuests(value: unknown): TerraceQuests {
  const source = object(value);
  return {
    treasureHunt: questLines(source.treasure_hunt),
    medals: list(source.medals).map((entry) => {
      const medal = object(entry);
      return {
        code: text(medal.code),
        label: text(medal.label),
        progress: count(medal.progress),
        target: count(medal.target),
        claimed: medal.claimed === true,
        earned: medal.earned === true,
      };
    }),
  };
}
