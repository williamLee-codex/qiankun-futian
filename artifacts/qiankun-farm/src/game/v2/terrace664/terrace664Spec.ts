/**
 * Approved 天工仙境 figures. Every number here is transcribed from the approved
 * 664 proposal (qa/terrace-664) and its simulator; nothing is added or tuned on
 * the client. Settlement, rewards and the official thresholds stay server side.
 */

export type TerraceMaterial = "soil" | "root" | "rock";

/** 靈障 per single cell, by material. */
export const MATERIAL_BARRIER: Readonly<Record<TerraceMaterial, number>> = {
  soil: 120,
  root: 250,
  rock: 400,
};

export const MATERIAL_LABELS: Readonly<Record<TerraceMaterial, string>> = {
  soil: "荒土",
  root: "樹根",
  rock: "岩石",
};

export type TerraceLayerSpec = {
  layer: number;
  soil: number;
  root: number;
  rock: number;
  addSoil: number;
  addRoot: number;
  addRock: number;
  slots: number;
  barrier: number;
  /** Base 仙果 per member: 朱果 / 菩提 / 造化. */
  fruit: readonly [number, number, number];
};

const RAW: readonly (readonly [number, number, number, number, number, number, number, number, number, number, number])[] = [
  [1, 12, 4, 0, 0, 0, 0, 2440, 6, 0, 0],
  [2, 14, 4, 1, 0, 0, 0, 3080, 8, 0, 0],
  [3, 15, 6, 1, 0, 0, 0, 3700, 10, 2, 0],
  [4, 16, 8, 1, 0, 0, 0, 4320, 12, 3, 0],
  [5, 22, 12, 2, 3, 2, 0, 6440, 0, 4, 0],
  [6, 24, 16, 4, 4, 3, 1, 8480, 0, 5, 0],
  [7, 28, 21, 5, 7, 5, 1, 10610, 0, 5, 1],
  [8, 32, 24, 8, 9, 7, 2, 13040, 0, 5, 1],
  [9, 34, 28, 14, 12, 10, 5, 16680, 0, 0, 2],
  [10, 37, 32, 19, 16, 14, 8, 20040, 0, 0, 2],
  [11, 38, 36, 26, 18, 17, 12, 23960, 10, 4, 2],
  [12, 41, 43, 36, 22, 23, 19, 30070, 14, 2, 2],
];

export const TERRACE_LAYERS: readonly TerraceLayerSpec[] = RAW.map(
  ([layer, soil, root, rock, addSoil, addRoot, addRock, barrier, red, bodhi, creation]) => ({
    layer,
    soil,
    root,
    rock,
    addSoil,
    addRoot,
    addRock,
    slots: soil + root + rock,
    barrier,
    fruit: [red, bodhi, creation] as const,
  }),
);

export const TERRACE_LAYER_COUNT = TERRACE_LAYERS.length;
export const TERRACE_TOTAL_SLOTS = TERRACE_LAYERS.reduce((sum, l) => sum + l.slots, 0);
export const TERRACE_TOTAL_BARRIER = TERRACE_LAYERS.reduce((sum, l) => sum + l.barrier, 0);

/** Per-member 仙果 for a full clear, before events. */
export const TERRACE_BASE_FRUIT = TERRACE_LAYERS.reduce<[number, number, number]>(
  (sum, l) => [sum[0] + l.fruit[0], sum[1] + l.fruit[1], sum[2] + l.fruit[2]],
  [0, 0, 0],
);

/** The team shares one layer at a time; each clear credits every seat. */
export const TERRACE_SEATS = 50;

export const TAP_QUOTA = {
  /** Mark strikes on any one seat per day; the rest of the daily taps are assists. */
  mark: 3,
  /** Team strikes per week, every seat and every kind counted once. */
  weekly: 1120,
} as const;

/**
 * 天工榜／破障榜跨隊合計：送審表寫「單隊擇優」，原型寫「跨隊合計」。
 * 母表確認前固定擇優單隊，切換只需改這一個常數。
 */
export const BOARD_SCORE_MODE: "best-team" | "sum-teams" = "best-team";

/** 自動開荒 hands over to 共工神石 once the approved run allowance is spent. */
export function autoHuntExhausted(runs: number): boolean {
  return runs >= AUTO_HUNT_LIMIT;
}

/** Seats 1..6 are the six officer slots; 7..50 are general members. */
export const SEATS = 50;

export type SeatRole = "captain" | "vice" | "foreman" | "member";

export const SEAT_ROLE_LABELS: Readonly<Record<SeatRole, string>> = {
  captain: "隊長",
  vice: "副隊長",
  foreman: "監工",
  member: "一般成員",
};

export function seatRole(seat: number): SeatRole {
  if (seat === 1) return "captain";
  if (seat === 2 || seat === 3) return "vice";
  if (seat >= 4 && seat <= 6) return "foreman";
  return "member";
}

/** Assist taps a seat may add on top of its three mark strikes. */
export function seatAssistBonus(seat: number): number {
  const role = seatRole(seat);
  return role === "captain" ? 3 : role === "vice" ? 2 : role === "foreman" ? 1 : 0;
}

/** Approved daily taps per seat: 6 / 5 / 4 / 3. */
export function dailyTapsForSeat(seat: number): number {
  return TAP_QUOTA.mark + seatAssistBonus(seat);
}

/** Full team of fifty: 1×6 + 2×5 + 3×4 + 44×3. */
export const FULL_TEAM_DAILY_TAPS = 160;
export const WEEKLY_TAPS = 1120;

/** 自動開荒 offers at most this many runs before the surface turns to 共工神石. */
export const AUTO_HUNT_LIMIT = 120;

/** 天工之力: every approved source, capped at 106. */
export const TIAN_POWER = {
  land: [
    { land: 1, bonus: 1, crystals: 0 },
    { land: 2, bonus: 2, crystals: 0 },
    { land: 3, bonus: 3, crystals: 0 },
    { land: 4, bonus: 5, crystals: 100 },
    { land: 5, bonus: 8, crystals: 300 },
    { land: 6, bonus: 12, crystals: 600 },
  ],
  pet: { xunxing: 1, suanni: 3, crystals450: 6, crystals799: 10 },
  friend: { perFriend: 0.5, capFriends: 80 },
  farmer: { crystals: 999, bonus: 15 },
  cap: 106,
  base: 30,
} as const;

export type TianPowerInput = {
  /** Which of the six lands are active and whether the paid crystal gate is met. */
  lands?: Partial<Record<1 | 2 | 3 | 4 | 5 | 6, boolean>>;
  crystals?: number;
  pets?: readonly string[];
  friends?: number;
  farmerEntitled?: boolean;
};

export type TianPower = {
  land: number;
  pet: number;
  friend: number;
  farmer: number;
  extra: number;
  reference: number;
};

export function tianPower(input: TianPowerInput = {}): TianPower {
  const crystals = Math.max(0, input.crystals ?? 0);
  const land = TIAN_POWER.land.reduce((sum, entry) => {
    const active = input.lands ? input.lands[entry.land as 1] === true : false;
    return active && crystals >= entry.crystals ? sum + entry.bonus : sum;
  }, 0);
  const pets = new Set(input.pets ?? []);
  const pet =
    (pets.has("尋星犬") ? TIAN_POWER.pet.xunxing : 0) +
    (pets.has("辟邪狻猊") ? TIAN_POWER.pet.suanni : 0) +
    (crystals >= 450 ? TIAN_POWER.pet.crystals450 : 0) +
    (crystals >= 799 ? TIAN_POWER.pet.crystals799 : 0);
  const friends = Math.min(TIAN_POWER.friend.capFriends, Math.max(0, input.friends ?? 0));
  const farmer = input.farmerEntitled === true || crystals >= TIAN_POWER.farmer.crystals ? TIAN_POWER.farmer.bonus : 0;
  const extra = Math.min(TIAN_POWER.cap, land + pet + friends * TIAN_POWER.friend.perFriend + farmer);
  return { land, pet, friend: friends * TIAN_POWER.friend.perFriend, farmer, extra, reference: TIAN_POWER.base + extra };
}

/** Approved strike roll; `wave` is the 0..1 fluctuation the server draws. */
export function rollTianPower(extra: number, wave: number): number {
  const bounded = Math.min(TIAN_POWER.cap, Math.max(0, extra));
  return Math.round(TIAN_POWER.base + bounded * (0.8 + 0.4 * Math.min(1, Math.max(0, wave))));
}

/** A member's weekly effective base breaks never pass 21 × 157. */
export const BREAKS_WEEK_CEILING = 3297;

/** Marks recorded per effective mark strike. */
export const MARKS_PER_STRIKE = { min: 1, max: 5 } as const;

export type TerraceEventKind = "marks" | "sharedMarks" | "fruit" | "teamFruit" | "allFruit" | "chip" | "clear" | "hold";

export type TerraceEvent = {
  kind: TerraceEventKind;
  /** Marks, chip targets or clear targets. */
  count?: number;
  /** 0 朱果, 1 菩提, 2 造化. */
  fruit?: 0 | 1 | 2;
  /** Fruit per seat, or the multiplier applied to every seat. */
  perSeat?: number;
};

/** Approved event table: six outcomes per tier, tiers 1..4, in slot order 01..06. */
export const TERRACE_EVENTS: Readonly<Record<1 | 2 | 3 | 4, readonly TerraceEvent[]>> = {
  1: [
    { kind: "marks", count: 1 },
    { kind: "marks", count: 2 },
    { kind: "fruit", fruit: 0, perSeat: 1 },
    { kind: "chip", count: 1 },
    { kind: "sharedMarks", count: 1 },
    { kind: "marks", count: 3 },
  ],
  2: [
    { kind: "chip", count: 2 },
    { kind: "fruit", fruit: 0, perSeat: 3 },
    { kind: "sharedMarks", count: 2 },
    { kind: "fruit", fruit: 1, perSeat: 1 },
    { kind: "teamFruit", fruit: 0, perSeat: 1 },
    { kind: "marks", count: 3 },
  ],
  3: [
    { kind: "clear", count: 1 },
    { kind: "sharedMarks", count: 2 },
    { kind: "fruit", fruit: 1, perSeat: 3 },
    { kind: "teamFruit", fruit: 1, perSeat: 1 },
    { kind: "fruit", fruit: 2, perSeat: 1 },
    { kind: "marks", count: 4 },
  ],
  4: [
    { kind: "clear", count: 3 },
    { kind: "sharedMarks", count: 3 },
    { kind: "fruit", fruit: 2, perSeat: 3 },
    { kind: "allFruit", perSeat: 1 },
    { kind: "marks", count: 5 },
    { kind: "hold" },
  ],
};

/** 天道輪 raises every tier boundary. */
export const EVENT_TIER_CUTS = {
  plain: [70, 86, 94, 98],
  wheel: [65, 83, 92, 97],
} as const;

export function eventTier(roll: number, wheel = false): 0 | 1 | 2 | 3 | 4 {
  const cuts = wheel ? EVENT_TIER_CUTS.wheel : EVENT_TIER_CUTS.plain;
  const scaled = Math.floor(roll * 100 + 1e-8);
  if (scaled < cuts[0]) return 0;
  if (scaled < cuts[1]) return 1;
  if (scaled < cuts[2]) return 2;
  if (scaled < cuts[3]) return 3;
  return 4;
}

/** 共工神石 accepts only the mark strikes a member has left. */
export const GONGGONG_RULES = {
  damageTarget: "barrier" as const,
  countsTowardHarmony: false,
  grantsExtraStrikes: false,
  marksPerStrike: MARKS_PER_STRIKE,
} as const;

/** Approved board thresholds by rank band; display only, awards stay server side. */
export type RankBand = { from: number; to: number };

export const RANK_BANDS: readonly RankBand[] = [
  { from: 1, to: 1 },
  { from: 2, to: 2 },
  { from: 3, to: 5 },
  { from: 6, to: 10 },
  { from: 11, to: 20 },
  { from: 21, to: 50 },
  { from: 51, to: 100 },
];

export type BoardThresholds = {
  /** 0 when the band has no 同心榜 places. */
  harmony: number;
  craft: number;
  breach: number;
};

export const BOARD_THRESHOLDS: readonly BoardThresholds[] = [
  { harmony: 111000, craft: 105, breach: 2750 },
  { harmony: 111000, craft: 100, breach: 2750 },
  { harmony: 110000, craft: 100, breach: 2700 },
  { harmony: 108000, craft: 100, breach: 2700 },
  { harmony: 0, craft: 95, breach: 2650 },
  { harmony: 0, craft: 95, breach: 2650 },
  { harmony: 0, craft: 95, breach: 2600 },
];

export const BOARD_LABELS = { harmony: "同心榜", craft: "天工榜", breach: "破障榜" } as const;

/** 天工靈符 declared by the approved chest reward list. */
export type TalismanCode = "T01" | "T02" | "T03" | "T04" | "T05" | "T06" | "T07" | "T08" | "T09" | "T10" | "T11" | "T12";

export type TalismanSpec = {
  code: TalismanCode;
  name: string;
  grade: "凡藏" | "靈藏" | "玄藏";
  /** Catalogue price. */
  zhu: number;
  bodhi: number;
  weeklySupply: number;
  weeklyUseCap: number;
  effect: string;
  /** `open` may be spent once the server releases it; `closed` stays display-only. */
  state: "open" | "closed";
  /** Whether the approved rules let it be spent on 不周山 (layer 13). */
  buzhou: boolean;
  /** Talismans that share one activation slot and cannot run together. */
  exclusiveWith?: readonly TalismanCode[];
};

/** Approved catalogue: qa/terrace-664-server .../tian-gong-talismans-shop-20261214. */
export const TALISMANS: readonly TalismanSpec[] = [
  { code: "T01", name: "天工保底符", grade: "凡藏", zhu: 8, bodhi: 0, weeklySupply: 5, weeklyUseCap: 5,
    effect: "三次印記敲擊至少三枚", state: "open", buzhou: true, exclusiveWith: ["T03"] },
  { code: "T02", name: "天工增擊符", grade: "靈藏", zhu: 12, bodhi: 3, weeklySupply: 5, weeklyUseCap: 5,
    effect: "命中時五成機會追加一次基礎傷害", state: "closed", buzhou: false },
  { code: "T03", name: "天工滿印符", grade: "凡藏", zhu: 5, bodhi: 0, weeklySupply: 1, weeklyUseCap: 1,
    effect: "一次印記敲擊固定五枚", state: "open", buzhou: true, exclusiveWith: ["T01"] },
  { code: "T04", name: "天工破岩符", grade: "凡藏", zhu: 6, bodhi: 0, weeklySupply: 3, weeklyUseCap: 3,
    effect: "指定岩石格一次破完", state: "open", buzhou: false },
  { code: "T05", name: "天工裂地符", grade: "靈藏", zhu: 8, bodhi: 2, weeklySupply: 3, weeklyUseCap: 3,
    effect: "三成機會觸發裂地（效果細節待核定）", state: "closed", buzhou: false },
  { code: "T06", name: "天工震山符", grade: "靈藏", zhu: 10, bodhi: 2, weeklySupply: 2, weeklyUseCap: 2,
    effect: "隨機既有格最多三格各破一點", state: "open", buzhou: false },
  { code: "T07", name: "天工豐收符", grade: "玄藏", zhu: 5, bodhi: 1, weeklySupply: 3, weeklyUseCap: 3,
    effect: "下層結算時三果擇一發放", state: "closed", buzhou: false },
  { code: "T08", name: "朱果賜福符", grade: "凡藏", zhu: 5, bodhi: 0, weeklySupply: 3, weeklyUseCap: 3,
    effect: "下層結算時發放朱果", state: "closed", buzhou: false },
  { code: "T09", name: "菩提賜福符", grade: "靈藏", zhu: 5, bodhi: 2, weeklySupply: 2, weeklyUseCap: 2,
    effect: "下層結算時發放菩提", state: "closed", buzhou: false },
  { code: "T10", name: "造化賜福符", grade: "玄藏", zhu: 5, bodhi: 3, weeklySupply: 1, weeklyUseCap: 1,
    effect: "下層結算時發放造化", state: "closed", buzhou: false },
  { code: "T11", name: "天工感應符", grade: "靈藏", zhu: 8, bodhi: 2, weeklySupply: 3, weeklyUseCap: 3,
    effect: "下一個天道事件五成機會降臨", state: "open", buzhou: false },
  { code: "T12", name: "天工問道符", grade: "玄藏", zhu: 15, bodhi: 5, weeklySupply: 1, weeklyUseCap: 1,
    effect: "下一個天道事件必定降臨", state: "open", buzhou: false },
];

/** T01 and T03 are deliberately never allowed to run together. */
export function talismanConflict(active: readonly TalismanCode[], next: TalismanCode): TalismanCode | null {
  const spec = TALISMANS.find((entry) => entry.code === next);
  if (!spec?.exclusiveWith) return null;
  return spec.exclusiveWith.find((code) => active.includes(code)) ?? null;
}

/** Whether the approved rules allow spending this talisman on the current layer. */
export function talismanAllowed(code: TalismanCode, layer: number): boolean {
  const spec = TALISMANS.find((entry) => entry.code === code);
  if (!spec || spec.state !== "open") return false;
  if (layer === 13) return spec.buzhou;
  return true;
}

export const TALISMAN_BY_CODE: Readonly<Record<TalismanCode, TalismanSpec>> = Object.fromEntries(
  TALISMANS.map((t) => [t.code, t]),
) as Record<TalismanCode, TalismanSpec>;
