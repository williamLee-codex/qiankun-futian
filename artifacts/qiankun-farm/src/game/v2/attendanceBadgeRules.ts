/**
 * 全勤徽章品階與星級。
 *
 * 唯一輸入是伺服器累積全勤次數（completedCycles），本模組不保存、不累加、
 * 不發放任何紀錄，只把次數換成品階與星星，因此不會形成平行累積系統。
 */
export type AttendanceTier = "green" | "blue" | "purple" | "gold" | "red" | "tricolor" | "rainbow";

export type AttendanceBadgeState = {
  tier: AttendanceTier;
  image: string;
  /** 該品階的起始次數；此數顯示為無星。 */
  tierStart: number;
  redStars: number;
  goldStars: number;
  /** 100 次以上凍結外觀，累積次數仍以 cumulative 呈現。 */
  capped: boolean;
  cumulative: number;
};

export const BADGE_IMAGE: Record<AttendanceTier, string> = {
  green: "badge_green.webp",
  blue: "badge_blue.webp",
  purple: "badge_purple.webp",
  gold: "badge_gold.webp",
  red: "badge_red.webp",
  tricolor: "badge_tricolor.webp",
  rainbow: "badge_rainbow.webp",
};

const LADDER: readonly { tier: AttendanceTier; start: number }[] = [
  { tier: "rainbow", start: 50 },
  { tier: "tricolor", start: 40 },
  { tier: "red", start: 30 },
  { tier: "gold", start: 20 },
  { tier: "purple", start: 10 },
  { tier: "blue", start: 5 },
  { tier: "green", start: 1 },
];

/** 100 次以上的外觀上限；核定前維持 99 次的外觀。 */
export const APPEARANCE_CAP = 99;

export function attendanceBadge(cumulative: number | null | undefined): AttendanceBadgeState | null {
  if (typeof cumulative !== "number" || !Number.isFinite(cumulative)) return null;
  const count = Math.floor(cumulative);
  if (count < 1) return null;
  const capped = count > APPEARANCE_CAP;
  const shown = capped ? APPEARANCE_CAP : count;
  const step = LADDER.find(entry => shown >= entry.start)!;
  const total = shown - step.start;
  return {
    tier: step.tier,
    image: BADGE_IMAGE[step.tier],
    tierStart: step.start,
    redStars: Math.floor(total / 5),
    goldStars: total % 5,
    capped,
    cumulative: count,
  };
}

export type StarKind = "red" | "gold";

/** 紅星在左、金星在右。 */
export function starSequence(state: AttendanceBadgeState | null): StarKind[] {
  if (!state) return [];
  return [...Array<StarKind>(state.redStars).fill("red"), ...Array<StarKind>(state.goldStars).fill("gold")];
}

/** 單排上限；99 次（9 紅＋4 金）剛好分成兩排，不超出顯示區域。 */
export const STARS_PER_ROW = 7;

export function starRows(sequence: StarKind[], perRow = STARS_PER_ROW): StarKind[][] {
  if (sequence.length <= perRow) return sequence.length ? [sequence] : [];
  const rows: StarKind[][] = [];
  for (let index = 0; index < sequence.length; index += perRow) rows.push(sequence.slice(index, index + perRow));
  return rows;
}

/**
 * 累積全勤次數的唯一來源。completedCycles 是已結束週期數，
 * 週期即使沒有 30/30 也會結束，因此不得用於品階。
 */
export function perfectBadgeCount(progress: { perfectBadges?: number | null } | null | undefined): number | null {
  const value = progress?.perfectBadges;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
