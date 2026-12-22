import { BOARD_THRESHOLDS, RANK_BANDS, type BoardThresholds } from "./terrace664Spec";

export type PlayerTeamRow = {
  player: string;
  team: string;
  /** 天工印記 this week on that single team. */
  marks: number;
  /** Effective base breaks this week on that single team. */
  breaks: number;
  /** 同心 score, which saturates at the full 664 barrier. */
  harmony: number;
};

export type PlayerBest = {
  /** 天工榜 entry: the single best team by marks. */
  craft: PlayerTeamRow | null;
  /** 破障榜 entry: the single best team by breaks. */
  breach: PlayerTeamRow | null;
};

/**
 * Both personal boards take one team per player, never a sum over teams. Ties
 * fall back to the lower team id only so replays are stable; that is not an
 * award rule.
 */
export function playerBest(rows: readonly PlayerTeamRow[]): PlayerBest {
  const pick = (value: (row: PlayerTeamRow) => number): PlayerTeamRow | null =>
    rows.reduce<PlayerTeamRow | null>((best, row) => {
      if (!best) return row;
      const delta = value(row) - value(best);
      if (delta > 0) return row;
      if (delta === 0 && row.team < best.team) return row;
      return best;
    }, null);
  return { craft: pick((row) => row.marks), breach: pick((row) => row.breaks) };
}

/** A mark crosses to every seat at most once per team per day. */
export function sharedMarkCredit(lastDay: number | null, thisDay: number): 0 | 1 {
  return lastDay === thisDay ? 0 : 1;
}

export function bandIndexForRank(rank: number): number | null {
  const index = RANK_BANDS.findIndex((band) => rank >= band.from && rank <= band.to);
  return index < 0 ? null : index;
}

export function thresholdsForRank(rank: number): (BoardThresholds & { from: number; to: number }) | null {
  const index = bandIndexForRank(rank);
  if (index === null) return null;
  return { ...BOARD_THRESHOLDS[index], ...RANK_BANDS[index] };
}

export type BoardRow = { rank: number; player: string; team: string; value: number };

export function describeBoardRows(rows: readonly (PlayerTeamRow & { rank: number })[], board: "harmony" | "craft" | "breach"): BoardRow[] {
  return rows
    .map((row) => ({
      rank: row.rank,
      player: row.player,
      team: row.team,
      value: board === "harmony" ? row.harmony : board === "craft" ? row.marks : row.breaks,
    }))
    .sort((a, b) => (a.rank - b.rank) || (a.team < b.team ? -1 : 1));
}

/** What the player still needs to reach the approved threshold of a band. */
export function gapToThreshold(value: number, threshold: number): number {
  return Math.max(0, threshold - value);
}
