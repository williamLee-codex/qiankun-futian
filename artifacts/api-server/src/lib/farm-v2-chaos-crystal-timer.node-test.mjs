import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHAOS_CRYSTAL_PERIOD_MS as P,
  initChaosCrystalPlanterTimer,
  settleChaosCrystalPlanter,
} from "./farm-v2-chaos-crystal-timer.ts";

const HOUR = 3_600_000;
const START = 1_800_000_000_000;

test("all six grades issue exact per-cycle rewards after 720 displayed hours", () => {
  assert.equal(P, 720 * HOUR);
  for (const [grade, chaosSeeds, earthPotVouchers] of [
    ["黃", 1, 0], ["玄", 1, 1], ["地", 2, 0],
    ["天", 2, 2], ["仙", 3, 0], ["神", 3, 3],
  ]) {
    const timer = initChaosCrystalPlanterTimer(START, grade);
    assert.equal(settleChaosCrystalPlanter(timer, START + P - 1).earned, null);
    assert.deepEqual(settleChaosCrystalPlanter(timer, START + P).earned, {
      firstCycleNumber: 1, firstCompletedAtMs: START + P, cycleCount: 1,
      grade, chaosSeeds, earthPotVouchers,
    });
  }
});

test("remove pauses progress, re-display resumes, and promotion preserves the remainder", () => {
  const first = Object.freeze(initChaosCrystalPlanterTimer(START, "黃"));
  const paused = settleChaosCrystalPlanter(first, START + 240 * HOUR, null);
  assert.equal(paused.earned, null);
  assert.equal(paused.remainingActiveMs, 480 * HOUR);
  const resumeAt = START + 240 * HOUR + 20 * P;
  const resumed = settleChaosCrystalPlanter(paused.state, resumeAt, "玄");
  assert.equal(resumed.remainingActiveMs, 480 * HOUR);
  assert.equal(resumed.earned, null);
  const upgraded = settleChaosCrystalPlanter(resumed.state, resumeAt + 80 * HOUR, "天");
  assert.equal(upgraded.remainingActiveMs, 400 * HOUR);
  const result = settleChaosCrystalPlanter(upgraded.state, resumeAt + 480 * HOUR);
  assert.deepEqual(result.earned, {
    firstCycleNumber: 1, firstCompletedAtMs: resumeAt + 480 * HOUR, cycleCount: 1,
    grade: "天", chaosSeeds: 2, earthPotVouchers: 2,
  });
  assert.equal(result.remainingActiveMs, P);
  assert.equal(first.accruedMs, 0);
});

test("settlement at an exact removal or promotion boundary uses the old grade", () => {
  const first = initChaosCrystalPlanterTimer(START, "玄");
  const promoted = settleChaosCrystalPlanter(first, START + P, "神");
  const removed = settleChaosCrystalPlanter(first, START + P, null);
  assert.deepEqual(promoted.earned, removed.earned);
  assert.equal(removed.earned.grade, "玄");
  assert.equal(removed.state.displayedRank, null);
  assert.equal(promoted.state.displayedRank, "神");
  const later = settleChaosCrystalPlanter(promoted.state, START + 2 * P);
  assert.equal(later.earned.grade, "神");
  assert.equal(later.earned.firstCycleNumber, 2);
});

test("one offline catch-up retains every boundary, and replaying a settled timestamp pays nothing", () => {
  const first = initChaosCrystalPlanterTimer(START, "神");
  const timestamp = START + 50 * P + 17;
  const offline = settleChaosCrystalPlanter(first, timestamp);
  assert.deepEqual(offline.earned, {
    firstCycleNumber: 1, firstCompletedAtMs: START + P, cycleCount: 50,
    grade: "神", chaosSeeds: 3, earthPotVouchers: 3,
  });
  assert.equal(offline.state.completedCycles, 50);
  assert.equal(offline.state.accruedMs, 17);
  assert.equal(offline.remainingActiveMs, P - 17);
  assert.deepEqual(settleChaosCrystalPlanter(offline.state, timestamp), {
    state: offline.state, earned: null, remainingActiveMs: P - 17,
  });
  const next = settleChaosCrystalPlanter(offline.state, START + 51 * P);
  assert.equal(next.earned.firstCycleNumber, 51);
  assert.equal(next.earned.firstCompletedAtMs, START + 51 * P);
});

test("splitting an active interval preserves cycle sequence, boundaries, and final state", () => {
  const seeded = initChaosCrystalPlanterTimer(START, "仙");
  const single = settleChaosCrystalPlanter(seeded, START + 9 * P + 5);
  let state = seeded;
  const ranges = [];
  for (const time of [START + P - 1, START + P + 10, START + 4 * P, START + 9 * P + 5]) {
    const change = settleChaosCrystalPlanter(state, time);
    state = change.state;
    if (change.earned) ranges.push(change.earned);
  }
  const expand = (r) => Array.from({length: r.cycleCount}, (_, i) => [
    r.firstCycleNumber + i, r.firstCompletedAtMs + i * P, r.grade,
    r.chaosSeeds, r.earthPotVouchers,
  ]);
  assert.deepEqual(state, single.state);
  assert.deepEqual(ranges.flatMap(expand), expand(single.earned));
});

test("a never-displayed planter does not get inferred offline time", () => {
  const paused = initChaosCrystalPlanterTimer(START);
  const resumed = settleChaosCrystalPlanter(paused, START + 9 * P, "地");
  assert.equal(resumed.earned, null);
  assert.equal(resumed.remainingActiveMs, P);
  assert.equal(settleChaosCrystalPlanter(resumed.state, START + 10 * P).earned.cycleCount, 1);
});

test("corrupt rows, stale timestamps, and unsafe sequence wrap are rejected", () => {
  const timer = initChaosCrystalPlanterTimer(START, "黃");
  assert.throws(() => settleChaosCrystalPlanter(timer, START - 1), RangeError);
  assert.throws(() => settleChaosCrystalPlanter(timer, START + 0.25), RangeError);
  assert.throws(() => settleChaosCrystalPlanter({ ...timer, accruedMs: P }, START), RangeError);
  assert.throws(() => settleChaosCrystalPlanter({ ...timer, completedCycles: -1 }, START), RangeError);
  assert.throws(() => settleChaosCrystalPlanter(timer, START, "無"), RangeError);
  assert.throws(() => settleChaosCrystalPlanter({
    ...timer, completedCycles: Number.MAX_SAFE_INTEGER,
  }, START + P), RangeError);
});
