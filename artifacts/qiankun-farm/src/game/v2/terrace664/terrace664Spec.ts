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
  /** Manual strikes per member per day. */
  daily: 21,
  /** Team strikes per week, manual plus assist plus 共工. */
  weekly: 1120,
  /** Mark strikes per member per day, before 共工 opens. */
  mark: 3,
} as const;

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
  /** `approved` effects are settled as documented; `pending` ones stay inert. */
  state: "approved" | "pending";
  effect: string;
};

export const TALISMANS: readonly TalismanSpec[] = [
  { code: "T01", name: "天工保底符", state: "pending", effect: "保底" },
  { code: "T02", name: "天工增擊符", state: "pending", effect: "增擊" },
  { code: "T03", name: "天工滿印符", state: "pending", effect: "滿印" },
  { code: "T04", name: "天工破岩符", state: "approved", effect: "岩石格額外破障" },
  { code: "T05", name: "天工裂地符", state: "pending", effect: "裂地" },
  { code: "T06", name: "天工震山符", state: "approved", effect: "同格多段傷害" },
  { code: "T07", name: "天工豐收符", state: "pending", effect: "豐收" },
  { code: "T08", name: "朱果賜福符", state: "pending", effect: "朱果" },
  { code: "T09", name: "菩提賜福符", state: "pending", effect: "菩提" },
  { code: "T10", name: "造化賜福符", state: "pending", effect: "造化" },
  { code: "T11", name: "天工感應符", state: "pending", effect: "感應" },
  { code: "T12", name: "天工問道符", state: "pending", effect: "問道" },
];

export const TALISMAN_BY_CODE: Readonly<Record<TalismanCode, TalismanSpec>> = Object.fromEntries(
  TALISMANS.map((t) => [t.code, t]),
) as Record<TalismanCode, TalismanSpec>;
