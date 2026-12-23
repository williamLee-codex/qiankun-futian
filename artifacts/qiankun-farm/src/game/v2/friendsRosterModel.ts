/** Farm V2 friend roster presentation. This does not mutate quotas or award points. */
export interface FriendRosterEntry {
  /** Opaque, stable identifier from the existing mutual-friend authority. */
  id: string;
  displayName: string;
  /** Only the current viewer's own saved relationship label, never the friend's private labels. */
  relationship: string | null;
  /** null = the server could not verify; never pretend this is not active. */
  farmerActive: boolean | null;
  activeDays: number;
  lastFarmLogin: number | null;
}

type RosterMetric = number | null;
export type FarmFriendsRosterRow = FriendRosterEntry & {
  avatarPath: string | null;
  lands: readonly (boolean|null)[];
  active: readonly (boolean|null)[];
  canBorrow: boolean;
  canAssist: boolean;
  canRecoverBorrow?: boolean;
  canRecoverAssist?: boolean;
};
export interface FarmFriendsRosterData {
  friends: readonly FarmFriendsRosterRow[];
  farmDates: readonly string[];
  capacity: RosterMetric;
  points: RosterMetric;
  pointLimit: RosterMetric;
  invited: RosterMetric;
  visited: RosterMetric;
  borrowed: RosterMetric;
  assisted: RosterMetric;
  /** Current preview server quota, or null when not verified. */
  operationDailyLimit: RosterMetric;
  invitationEnabled: boolean;
}

const naturalKey = (id: string) => id.normalize("NFKC").toLocaleLowerCase("zh-TW");
const rankedTime = (value: number | null) => typeof value === "number" && Number.isFinite(value) ? value : -1;
const rankedDays = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 7 ? n : 0;
const hasRelation = (row: FriendRosterEntry) => !!row.relationship?.trim();

export function orderFriends<T extends FriendRosterEntry>(rows: readonly T[]): T[] {
  return [...rows].sort((a,b) =>
    Number(hasRelation(b))-Number(hasRelation(a)) ||
    Number(b.farmerActive === true)-Number(a.farmerActive === true) ||
    rankedDays(b.activeDays)-rankedDays(a.activeDays) ||
    rankedTime(b.lastFarmLogin)-rankedTime(a.lastFarmLogin) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function sliceFriendsPage<T extends FriendRosterEntry>(
  rows:readonly T[],
  options:{mode:"desktop"|"mobile"; page:number; query?:string; pageSize?:number},
) {
  const defaultSlots=options.mode === "mobile" ? 5 : 15;
  const slots=typeof options.pageSize==="number"&&Number.isSafeInteger(options.pageSize)&&options.pageSize>0&&options.pageSize<=defaultSlots?options.pageSize:defaultSlots;
  const term=naturalKey(options.query?.trim() || "");
  const sorted=orderFriends(term ? rows.filter(row=>naturalKey(row.displayName).includes(term)) : rows);
  const totalPages=Math.max(1,Math.ceil(sorted.length/slots));
  const page=Math.min(totalPages,Math.max(1,Number.isSafeInteger(options.page)?options.page:1));
  return {rows:sorted.slice((page-1)*slots,page*slots),slots,page,totalPages,filteredCount:sorted.length};
}

/** Potential points only. Each actual earned point must come from the server's mutation receipt. */
export function friendActions(farmerActive:boolean|null) {
  const ordinary=farmerActive === false;
  return {
    cave:{enabled:true,points:farmerActive===null ? null : farmerActive ? 2 : 0},
    borrow:{enabled:ordinary,points:ordinary ? 1 : null},
    assist:{enabled:ordinary,points:ordinary ? 1 : null},
  };
}

export function mutualVisitSummary(rows:readonly Pick<FriendRosterEntry,"id"|"farmerActive">[]) {
  const byId=new Map<string,boolean|null>();
  for (const row of rows) {
    const incoming=typeof row.farmerActive==="boolean" ? row.farmerActive : null;
    byId.set(row.id,byId.has(row.id)&&byId.get(row.id)!==incoming ? null : incoming);
  }
  const friendCount=byId.size;
  const states=[...byId.values()];
  const known=states.every(state=>state!==null);
  const active=states.filter(state=>state===true).length;
  const bonus=Math.floor(friendCount/5);
  return {friendCount,activeFarmers:known?active:null,actionLimit:known?friendCount-active:null,growthPercent:bonus,harvestPercent:bonus};
}

/** Unknown, including history from before there was a confirmed log, stays null. */
export function decodeRecentFarmActivity(dates:readonly string[], receipts:unknown) {
  if(dates.length!==7 || new Set(dates).size!==7 || dates.some((day,index)=>!/^\d{4}-\d{2}-\d{2}$/.test(day) || (index>0 && day<=dates[index-1]))) {
    throw new RangeError("Expected seven ordered farm dates");
  }
  const record=receipts && typeof receipts==="object" && !Array.isArray(receipts) ? receipts as Record<string,unknown> : null;
  return dates.map(day => {
    const value=record && Object.hasOwn(record,day) ? record[day] : null;
    return typeof value==="boolean" ? value : null;
  });
}
