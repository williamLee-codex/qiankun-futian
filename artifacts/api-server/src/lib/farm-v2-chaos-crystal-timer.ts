/** Independent of the farm's 72-hour Chaos Land mechanic. */
export const CHAOS_CRYSTAL_PERIOD_MS = 720 * 60 * 60 * 1_000;

export const CHAOS_CRYSTAL_REWARDS = Object.freeze({
  黃: Object.freeze({ chaosSeeds: 1, earthPotVouchers: 0 }),
  玄: Object.freeze({ chaosSeeds: 1, earthPotVouchers: 1 }),
  地: Object.freeze({ chaosSeeds: 2, earthPotVouchers: 0 }),
  天: Object.freeze({ chaosSeeds: 2, earthPotVouchers: 2 }),
  仙: Object.freeze({ chaosSeeds: 3, earthPotVouchers: 0 }),
  神: Object.freeze({ chaosSeeds: 3, earthPotVouchers: 3 }),
} as const);

export type ChaosCrystalRank = keyof typeof CHAOS_CRYSTAL_REWARDS;

/** Persist per player/species, not per pot UUID, so swapping or upgrading cannot reset progress. */
export type ChaosCrystalPlanterTimer = Readonly<{
  settledAtMs: number;
  displayedRank: ChaosCrystalRank | null;
  accruedMs: number;
  completedCycles: number;
}>;

/**
 * A compact, lossless run earned under one displayed grade. Cycle i (zero-based)
 * has key firstCycleNumber + i and boundary firstCompletedAtMs + i * period.
 * Persistence must atomically save the timer and journal every cycle in the run.
 */
export type ChaosCrystalEarnedRun = Readonly<{
  firstCycleNumber: number;
  firstCompletedAtMs: number;
  cycleCount: number;
  grade: ChaosCrystalRank;
  chaosSeeds: number;
  earthPotVouchers: number;
}>;

export type ChaosCrystalSettlement = Readonly<{
  state: ChaosCrystalPlanterTimer;
  earned: ChaosCrystalEarnedRun | null;
  remainingActiveMs: number;
}>;

function assertNonnegativeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Invalid chaos crystal ${field}`);
  }
}

function assertRank(rank: ChaosCrystalRank | null): void {
  if (rank !== null && !Object.prototype.hasOwnProperty.call(CHAOS_CRYSTAL_REWARDS, rank)) {
    throw new RangeError("Invalid chaos crystal displayed rank");
  }
}

/** Explicit cutover for a player with no timer. Earlier accrued time is never inferred. */
export function initChaosCrystalPlanterTimer(
  nowMs: number,
  displayedRank: ChaosCrystalRank | null = null,
): ChaosCrystalPlanterTimer {
  assertNonnegativeInteger(nowMs, "time");
  assertRank(displayedRank);
  return { settledAtMs: nowMs, displayedRank, accruedMs: 0, completedCycles: 0 };
}

/**
 * Settle the old display state through nowMs, then apply the display transition.
 * Use the server clock after locking the current timer and displayed planter.
 * A stale clock is rejected rather than moving the checkpoint backwards.
 */
export function settleChaosCrystalPlanter(
  previous: ChaosCrystalPlanterTimer,
  nowMs: number,
  nextDisplayedRank: ChaosCrystalRank | null = previous.displayedRank,
): ChaosCrystalSettlement {
  assertNonnegativeInteger(previous.settledAtMs, "checkpoint");
  assertNonnegativeInteger(previous.accruedMs, "accrual");
  assertNonnegativeInteger(previous.completedCycles, "cycle sequence");
  assertNonnegativeInteger(nowMs, "time");
  assertRank(previous.displayedRank);
  assertRank(nextDisplayedRank);

  if (previous.accruedMs >= CHAOS_CRYSTAL_PERIOD_MS || nowMs < previous.settledAtMs) {
    throw new RangeError("Invalid chaos crystal checkpoint");
  }

  const period = CHAOS_CRYSTAL_PERIOD_MS;
  const grade = previous.displayedRank;
  const elapsedMs = grade === null ? 0 : nowMs - previous.settledAtMs;
  // Break out full cycles before adding the previous remainder to avoid overflow.
  const carryMs = previous.accruedMs + (elapsedMs % period);
  const cycleCount = Math.floor(elapsedMs / period) + Math.floor(carryMs / period);
  const accruedMs = carryMs % period;
  const completedCycles = previous.completedCycles + cycleCount;
  assertNonnegativeInteger(completedCycles, "cycle sequence");

  const earned: ChaosCrystalEarnedRun | null =
    grade !== null && cycleCount > 0
      ? {
        firstCycleNumber: previous.completedCycles + 1,
        firstCompletedAtMs: previous.settledAtMs + (period - previous.accruedMs),
        cycleCount,
        grade,
        ...CHAOS_CRYSTAL_REWARDS[grade],
      }
      : null;

  return {
    state: { settledAtMs: nowMs, displayedRank: nextDisplayedRank, accruedMs, completedCycles },
    earned,
    remainingActiveMs: period - accruedMs,
  };
}
