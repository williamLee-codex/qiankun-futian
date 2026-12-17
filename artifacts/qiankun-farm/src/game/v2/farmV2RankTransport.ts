import type {
  PeakBoardRead, PeakTrack, RankBoard, RankBoardRead, RankKind, RankPanelTransport,
} from "./farmV2RankReadContract";

function invalid(): never {
  throw new Error("FARM_RANK_RESPONSE_INVALID");
}

function cycleKey(value: unknown): string {
  if (typeof value !== "string" || !value) invalid();
  return value;
}

export function parseRankBoardRead(raw: unknown, kind: RankKind, board: RankBoard): RankBoardRead {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid();
  const value = raw as Record<string, unknown>;
  if (value.kind !== kind || value.board !== board) invalid();
  if (value.scale !== 1 && value.scale !== 1440000) invalid();
  if (!Array.isArray(value.history) || !Array.isArray(value.slots)) invalid();
  if (!value.personal || typeof value.personal !== "object" || Array.isArray(value.personal)) invalid();
  if (value.period !== null) {
    if (!value.period || typeof value.period !== "object" || Array.isArray(value.period)) invalid();
    if (typeof (value.period as Record<string, unknown>).settled !== "boolean") invalid();
  }
  return value as unknown as RankBoardRead;
}

export function parsePeakBoardRead(raw: unknown, track: PeakTrack): PeakBoardRead {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid();
  const value = raw as Record<string, unknown>;
  if (value.achievement !== track || typeof value.label !== "string") invalid();
  if (!Array.isArray(value.entries)) invalid();
  return value as unknown as PeakBoardRead;
}

export function rankTransport(
  request: (path: string, method: "GET" | "POST") => Promise<unknown>,
): RankPanelTransport {
  return {
    board: async (kind, board, cycle) =>
      parseRankBoardRead(
        await request(`farm/v2/rankings/${kind}/${board}${cycle === null ? "" : `?cycle=${encodeURIComponent(cycleKey(cycle))}`}`, "GET"),
        kind, board),
    peak: async (track, after) =>
      parsePeakBoardRead(
        await request(`farm/v2/rankings/peak/${track}${after === null ? "" : `?after=${encodeURIComponent(cycleKey(after))}`}`, "GET"),
        track),
  };
}
