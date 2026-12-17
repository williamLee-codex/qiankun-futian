import { describe, expect, it } from "vitest";
import {
  describeBoardRows,
  gapToThreshold,
  playerBest,
  sharedMarkCredit,
  thresholdsForRank,
  type PlayerTeamRow,
} from "./terrace664Boards";

const rows: PlayerTeamRow[] = [
  { player: "a", team: "team-8", marks: 18, breaks: 130, harmony: 100 },
  { player: "a", team: "team-10", marks: 25, breaks: 100, harmony: 120 },
  { player: "a", team: "team-11", marks: 21, breaks: 110, harmony: 110 },
  { player: "b", team: "team-8", marks: 12, breaks: 70, harmony: 90 },
];

describe("terrace three boards", () => {
  it("takes one team per player for each personal board", () => {
    const best = playerBest(rows);
    expect(best.craft?.team).toBe("team-10");
    expect(best.craft?.marks).toBe(25);
    expect(best.breach?.team).toBe("team-8");
    expect(best.breach?.breaks).toBe(130);
    expect(rows).toHaveLength(4);
  });

  it("settles ties by team id only so replays stay stable", () => {
    const best = playerBest([
      { player: "c", team: "team-20", marks: 20, breaks: 100, harmony: 1 },
      { player: "c", team: "team-19", marks: 20, breaks: 100, harmony: 1 },
    ]);
    expect(best.craft?.team).toBe("team-19");
    expect(best.breach?.team).toBe("team-19");
  });

  it("gives an empty player no board entry", () => {
    expect(playerBest([])).toEqual({ craft: null, breach: null });
  });

  it("credits a shared mark at most once per team per day", () => {
    expect(sharedMarkCredit(null, 1)).toBe(1);
    expect(sharedMarkCredit(1, 1)).toBe(0);
    expect(sharedMarkCredit(1, 2)).toBe(1);
  });

  it("reads the approved thresholds per rank band", () => {
    expect(thresholdsForRank(1)).toEqual({ from: 1, to: 1, harmony: 111000, craft: 105, breach: 2750 });
    expect(thresholdsForRank(7)).toEqual({ from: 6, to: 10, harmony: 108000, craft: 100, breach: 2700 });
    expect(thresholdsForRank(51)).toEqual({ from: 51, to: 100, harmony: 0, craft: 95, breach: 2600 });
    expect(thresholdsForRank(101)).toBeNull();
  });

  it("reports the remaining gap to a threshold", () => {
    expect(gapToThreshold(2600, 2650)).toBe(50);
    expect(gapToThreshold(2700, 2650)).toBe(0);
  });

  it("labels board rows by board and rank", () => {
    const described = describeBoardRows([
      { player: "b", team: "team-8", marks: 12, breaks: 70, harmony: 90, rank: 2 },
      { player: "a", team: "team-10", marks: 25, breaks: 100, harmony: 120, rank: 1 },
    ], "craft");
    expect(described.map((row) => [row.rank, row.value])).toEqual([[1, 25], [2, 12]]);
  });
});
