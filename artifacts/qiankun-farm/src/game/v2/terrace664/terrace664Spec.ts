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
 * 天工榜與破障榜各取個人最高單隊成績，不同榜可以是不同隊，跨隊累加不存在。
 * The server owns the award parameters; this constant only names the rule.
 */
export const BOARD_SCORE_BASIS = "best-single-team" as const;

/**
 * 共工神石 opens only after every one of the twelve layers is cleared and is
 * fought with the qualified taps left that day. 自動開荒 counts nothing here.
 */
export function gonggongOpen(clearedLayers: number): boolean {
  return clearedLayers >= TERRACE_LAYER_COUNT;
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


/** 天工之力: every approved source, capped at 106. */
export const TIAN_POWER = {
  /** Six fields pay 1/2/3/5/8/12 once the field is held; no crystal gate. */
  land: [
    { land: 1, bonus: 1 },
    { land: 2, bonus: 2 },
    { land: 3, bonus: 3 },
    { land: 4, bonus: 5 },
    { land: 5, bonus: 8 },
    { land: 6, bonus: 12 },
  ],
  /** 凡／靈／仙／神品 each contribute 1/3/6/10. */
  pet: { fan: 1, ling: 3, xian: 6, shen: 10 },
  friend: { perFriend: 0.5, capFriends: 80 },
  farmer: { bonus: 15 },
  cap: 106,
  base: 30,
  wave: { min: 0.8, max: 1.2 },
} as const;

export type PetGrade = "fan" | "ling" | "xian" | "shen";

export type TianPowerInput = {
  lands?: Partial<Record<1 | 2 | 3 | 4 | 5 | 6, boolean>>;
  petGrades?: readonly PetGrade[];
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
  const land = TIAN_POWER.land.reduce(
    (sum, entry) => (input.lands?.[entry.land as 1] === true ? sum + entry.bonus : sum),
    0,
  );
  const pet = (input.petGrades ?? []).reduce((sum, grade) => sum + TIAN_POWER.pet[grade], 0);
  const friends = Math.min(TIAN_POWER.friend.capFriends, Math.max(0, input.friends ?? 0));
  const farmer = input.farmerEntitled === true ? TIAN_POWER.farmer.bonus : 0;
  const extra = Math.min(TIAN_POWER.cap, land + pet + friends * TIAN_POWER.friend.perFriend + farmer);
  return { land, pet, friend: friends * TIAN_POWER.friend.perFriend, farmer, extra, reference: TIAN_POWER.base + extra };
}

/**
 * Approved strike roll: 30 + extra × 80%–120%, rounded once at the end. The
 * fluctuation applies to the extra only, never to the fixed base of 30.
 */
export function rollTianPower(extra: number, wave: number): number {
  const bounded = Math.min(TIAN_POWER.cap, Math.max(0, extra));
  const factor = TIAN_POWER.wave.min + (TIAN_POWER.wave.max - TIAN_POWER.wave.min) * Math.min(1, Math.max(0, wave));
  return TIAN_POWER.base + Math.round(bounded * factor);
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
  zhu: number;
  bodhi: number;
  weeklySupply: number;
  weeklyUseCap: number;
  /** Approved effect, kept in the order the authority index lists it. */
  effect: string;
  /** Approved activation order; a later talisman overrides an earlier one. */
  order: number;
  /** 不周山 allows T01, T02, T03, T11, T12 and forbids T04–T10. */
  buzhou: boolean;
};

/** Approved catalogue: tian-gong-talismans-shop-20261214 plus the 12/17 authority index. */
export const TALISMANS: readonly TalismanSpec[] = [
  { code: "T01", name: "天工保底符", grade: "凡藏", zhu: 8, bodhi: 0, weeklySupply: 5, weeklyUseCap: 5, order: 1,
    effect: "接下來三次印記敲擊，每次不足三枚時補至三枚", buzhou: true },
  { code: "T02", name: "天工增擊符", grade: "靈藏", zhu: 12, bodhi: 3, weeklySupply: 5, weeklyUseCap: 5, order: 2,
    effect: "接下來三次印記敲擊，各有五成機率追加一次基礎傷害，不另扣敲擊或其他靈符次數", buzhou: true },
  { code: "T03", name: "天工滿印符", grade: "凡藏", zhu: 5, bodhi: 0, weeklySupply: 1, weeklyUseCap: 1, order: 3,
    effect: "印記敲擊固定五枚，覆寫保底與其他印記加成", buzhou: true },
  { code: "T04", name: "天工破岩符", grade: "凡藏", zhu: 6, bodhi: 0, weeklySupply: 3, weeklyUseCap: 3, order: 4,
    effect: "清除指定岩石格全部靈障", buzhou: false },
  { code: "T05", name: "天工裂地符", grade: "靈藏", zhu: 8, bodhi: 2, weeklySupply: 3, weeklyUseCap: 3, order: 5,
    effect: "接下來三擊各三成機會加倍", buzhou: false },
  { code: "T06", name: "天工震山符", grade: "靈藏", zhu: 10, bodhi: 2, weeklySupply: 2, weeklyUseCap: 2, order: 6,
    effect: "最多三格各扣八十至一百二十靈障", buzhou: false },
  { code: "T07", name: "天工豐收符", grade: "玄藏", zhu: 5, bodhi: 1, weeklySupply: 3, weeklyUseCap: 3, order: 7,
    effect: "通關結算時，三成機率使本層一種原本可領的仙果基礎量加倍", buzhou: false },
  { code: "T08", name: "朱果賜福符", grade: "凡藏", zhu: 5, bodhi: 0, weeklySupply: 3, weeklyUseCap: 3, order: 8,
    effect: "通關結算時，本層基礎朱果增加三成", buzhou: false },
  { code: "T09", name: "菩提賜福符", grade: "靈藏", zhu: 5, bodhi: 2, weeklySupply: 2, weeklyUseCap: 2, order: 9,
    effect: "通關結算時，本層基礎菩提果增加三成", buzhou: false },
  { code: "T10", name: "造化賜福符", grade: "玄藏", zhu: 5, bodhi: 3, weeklySupply: 1, weeklyUseCap: 1, order: 10,
    effect: "通關結算時，本層基礎造化果增加三成", buzhou: false },
  { code: "T11", name: "天工感應符", grade: "靈藏", zhu: 8, bodhi: 2, weeklySupply: 3, weeklyUseCap: 3, order: 11,
    effect: "下一個天道事件五成機會降臨", buzhou: true },
  { code: "T12", name: "天工問道符", grade: "玄藏", zhu: 15, bodhi: 5, weeklySupply: 1, weeklyUseCap: 1, order: 12,
    effect: "下一個天道事件必定降臨", buzhou: true },
];

export const TALISMAN_BY_CODE: Readonly<Record<TalismanCode, TalismanSpec>> = Object.fromEntries(
  TALISMANS.map((entry) => [entry.code, entry]),
) as Record<TalismanCode, TalismanSpec>;

/**
 * Resolve the mark count a strike carries. T01 caps the floor at three and T03
 * overrides it to five; the approved order decides, never a client guess.
 */
export function resolveMarkTalisman(
  active: readonly TalismanCode[],
  rolledMarks: number,
): { marks: number; source: TalismanCode | null } {
  const ordered = [...active]
    .map((code) => TALISMAN_BY_CODE[code])
    .filter((entry): entry is TalismanSpec => Boolean(entry) && (entry!.code === "T01" || entry!.code === "T03"))
    .sort((a, b) => a.order - b.order);
  let marks = rolledMarks;
  let source: TalismanCode | null = null;
  for (const entry of ordered) {
    if (entry.code === "T01") { marks = Math.max(3, marks); source = "T01"; }
    if (entry.code === "T03") { marks = 5; source = "T03"; }
  }
  return { marks, source };
}

/** Mechanisms the authority index pins for the talismans and the 神鼎. */
export const TERRACE_MECHANICS = {
  rock: { clears: "all" },
  landslide: { strikes: 3, chance: 0.3, multiplier: 2 },
  quake: { cells: 3, min: 80, max: 120 },
  ding: { chance: 0.1, multiplier: 2 },
  hunt: { tiers: [0.02, 0.008, 0.002] },
} as const;

/** 不周山 runs the five approved talismans and forbids T04–T10. */
export function talismanAllowed(code: TalismanCode, layer: number): boolean {
  const spec = TALISMAN_BY_CODE[code];
  if (!spec) return false;
  return layer === 13 ? spec.buzhou : true;
}

/** The 24 approved event results: six per tier in Drive original order. */
export const TERRACE_EVENT_ART: Readonly<Record<1 | 2 | 3 | 4, readonly { index: number; name: string; label: string }[]>> = {
  1: [
    { index: 1, name: "靈泉洗心", label: "天道降臨" },
    { index: 2, name: "清風拂塵", label: "同心印記 1 枚" },
    { index: 3, name: "草木感恩", label: "仙果 +1" },
    { index: 4, name: "水脈初通", label: "靈障衝擊 1 格" },
    { index: 5, name: "天降甘霖", label: "全隊仙果 +1" },
    { index: 6, name: "靈氣入體", label: "天道賜印 3 枚" },
  ],
  2: [
    { index: 1, name: "地脈共鳴", label: "靈障衝擊 2 格" },
    { index: 2, name: "仙泉賜福", label: "仙果 +3" },
    { index: 3, name: "天地同心", label: "同心印記 2 枚" },
    { index: 4, name: "菩提結緣", label: "仙果 +1" },
    { index: 5, name: "福澤靈田", label: "全隊仙果 +1" },
    { index: 6, name: "靈光照身", label: "天道賜印 3 枚" },
  ],
  3: [
    { index: 1, name: "天雷破障", label: "破障 1 格" },
    { index: 2, name: "紫氣東來", label: "同心印記 2 枚" },
    { index: 3, name: "菩提賜福", label: "仙果 +3" },
    { index: 4, name: "地湧金蓮", label: "全隊仙果 +1" },
    { index: 5, name: "造化初現", label: "仙果 +1" },
    { index: 6, name: "天道垂青", label: "天道賜印 4 枚" },
  ],
  4: [
    { index: 1, name: "九霄雷動", label: "破障 3 格" },
    { index: 2, name: "天恩普降", label: "同心印記 3 枚" },
    { index: 3, name: "造化賜福", label: "仙果 +3" },
    { index: 4, name: "萬物豐盈", label: "全隊三果 +1" },
    { index: 5, name: "天人合一", label: "天道賜印 5 枚" },
    { index: 6, name: "天道賜恩", label: "天道降臨（未匹配）" },
  ],
};

const EVENT_FOLDERS = ["initial", "resonance", "manifest", "descent"] as const;

const EVENT_SPRITES = new Map(EVENT_FOLDERS.flatMap((folder, index) =>
  TERRACE_EVENT_ART[(index + 1) as 1 | 2 | 3 | 4].map((entry) => {
    const code = `${folder}-0${entry.index}`;
    return [code, { ...entry, tier: index + 1, code }] as const;
  })));

export const TERRACE_DAILY_ART = {
  "daily-01": "飲用靈泉", "daily-02": "沐浴淨身", "daily-03": "拔除雜草",
  "daily-04": "疏通水道", "daily-05": "靜坐悟道", "daily-06": "照料仙樹",
} as const;

function eventArt(tier: number, label: string, code?: string) {
  if (!Number.isInteger(tier) || tier < 1 || tier > 4) return null;
  if (code !== undefined) {
    const exact = EVENT_SPRITES.get(code);
    return exact?.tier === tier ? exact : null;
  }
  // Compatibility for older snapshots only; an unmatched label is not an event ID.
  const candidates = [...EVENT_SPRITES.values()].filter((entry) =>
    entry.tier === tier && (entry.name === label || entry.label === label));
  return candidates.length === 1 ? candidates[0] : null;
}

export function eventArtPath(assetBase: string, tier: number, label: string, code?: string): string | null {
  const entry = eventArt(tier, label, code);
  return entry ? `${assetBase}images/farm/terrace/events/${entry.code}.png` : null;
}

export function eventArtName(tier: number, label: string, code?: string): string | null {
  return eventArt(tier, label, code)?.name ?? null;
}

export const TERRACE_ART = {
  talisman: (assetBase: string, code: TalismanCode) => `${assetBase}images/farm/terrace/talismans/${code}.png`,
  rankbook: (assetBase: string, mobile: boolean) =>
    `${assetBase}images/farm/terrace/rankbook/rank-book-${mobile ? "mobile" : "desktop"}.png`,
  medal: (assetBase: string, label: string) => {
    const file = label.includes("無極") ? "medal-limitless"
      : label.includes("撼岳") ? "medal-move-mountain"
      : label.includes("破障") ? "medal-open-mountain"
      : null;
    return file ? `${assetBase}images/farm/terrace/medals/${file}.png` : null;
  },
} as const;
