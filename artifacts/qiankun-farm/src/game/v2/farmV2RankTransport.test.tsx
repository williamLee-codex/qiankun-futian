// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePeakBoardRead, parseRankBoardRead, rankTransport } from "./farmV2RankTransport";
import { FarmRankCandidatePanel } from "./FarmRankCandidatePanel";

const boardRead = {
  kind: "week", board: "total", scale: 1,
  period: { key: "2026-W51", startsAt: "2026-12-14T00:00:00Z", endsAt: "2026-12-21T00:00:00Z", settled: false },
  history: [],
  slots: [
    { place: 1, minimum: "1000", score: "1440000", vacant: false, mine: false },
    { place: 2, minimum: "500", score: null, vacant: true, mine: false },
  ],
  personal: { place: null, score: null, toMinimum: "1000", toPrevious: null, toFirst: null, remainingSeconds: 3600 },
};
const peakRead = {
  achievement: "heaven_complete", label: "天道圓滿",
  entries: [{ place: "1", mine: true }], mine: { place: "1", earnedAt: "2026-12-01T00:00:00Z" }, next: null,
};

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("天道殿 transport", () => {
  it("builds the approved read paths", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(boardRead)
      .mockResolvedValueOnce({ ...boardRead, kind: "season", board: "merit" })
      .mockResolvedValueOnce(peakRead)
      .mockResolvedValueOnce(peakRead);
    const transport = rankTransport(request);
    await transport.board("week", "total", null);
    await transport.board("season", "merit", "2026-S3");
    await transport.peak("heaven_complete", null);
    await transport.peak("heaven_complete", "40");
    expect(request).toHaveBeenNthCalledWith(1, "farm/v2/rankings/week/total", "GET");
    expect(request).toHaveBeenNthCalledWith(2, "farm/v2/rankings/season/merit?cycle=2026-S3", "GET");
    expect(request).toHaveBeenNthCalledWith(3, "farm/v2/rankings/peak/heaven_complete", "GET");
    expect(request).toHaveBeenNthCalledWith(4, "farm/v2/rankings/peak/heaven_complete?after=40", "GET");
  });

  it("rejects a projection for another board", () => {
    expect(() => parseRankBoardRead({ ...boardRead, board: "merit" }, "week", "total")).toThrow("FARM_RANK_RESPONSE_INVALID");
    expect(() => parseRankBoardRead({ ...boardRead, scale: 7 }, "week", "total")).toThrow("FARM_RANK_RESPONSE_INVALID");
    expect(() => parsePeakBoardRead({ ...peakRead, achievement: "farm_complete" }, "heaven_complete")).toThrow("FARM_RANK_RESPONSE_INVALID");
  });
});

describe("天道殿 panel", () => {
  it("reads the weekly board and switches to the season and peak views", async () => {
    const board = vi.fn().mockResolvedValue(boardRead);
    const peak = vi.fn().mockResolvedValue(peakRead);
    render(<FarmRankCandidatePanel enabled transport={{ board, peak }} assetBase="/" onClose={vi.fn()} embeddedInDialog />);
    await waitFor(() => expect(board).toHaveBeenCalledWith("week", "total", null));
    expect(await screen.findByText("1,440,000")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "季榜" }));
    await waitFor(() => expect(board).toHaveBeenCalledWith("season", "total", null));
    fireEvent.click(screen.getByRole("button", { name: "登峰" }));
    await waitFor(() => expect(peak).toHaveBeenCalled());
    expect(peak.mock.calls[0]![1]).toBeNull();
  });

  it("keeps working on a phone viewport", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const board = vi.fn().mockResolvedValue(boardRead);
    const peak = vi.fn().mockResolvedValue(peakRead);
    const { container } = render(<FarmRankCandidatePanel enabled transport={{ board, peak }} assetBase="/" onClose={vi.fn()} embeddedInDialog />);
    expect(container.querySelector(".farm-rank-art-mobile")).toBeTruthy();
    await waitFor(() => expect(board).toHaveBeenCalledWith("week", "total", null));
    expect(await screen.findByText("1,440,000")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "登峰" }));
    await waitFor(() => expect(peak).toHaveBeenCalled());
  });

  it("requests nothing without a transport", () => {
    render(<FarmRankCandidatePanel enabled assetBase="/" onClose={vi.fn()} embeddedInDialog />);
    expect(screen.queryByText("1,440,000")).toBeNull();
  });
});
