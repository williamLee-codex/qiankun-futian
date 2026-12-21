import { describe, expect, it } from "vitest";
import { reviewBadge, reviewTeamName } from "./teamNameReview";

describe("隊名本地檢核", () => {
  it("passes an approved-looking name through unchanged", () => {
    for (const name of ["天工小隊", "Team 88", "御策・羅盤", "  spaced  "]) {
      expect(reviewTeamName(name)).toEqual({ ok: true, name });
    }
  });

  it("never trims, folds or limits the name itself", () => {
    const long = "隊".repeat(200);
    expect(reviewTeamName(long)).toEqual({ ok: true, name: long });
    const spaced = "  保留空白  ";
    const result = reviewTeamName(spaced);
    expect(result.ok && result.name).toBe(spaced);
  });

  it("refuses a name that cannot be sent at all", () => {
    expect(reviewTeamName("")).toEqual({ ok: false, reason: "empty" });
    expect(reviewTeamName("   ")).toEqual({ ok: false, reason: "empty" });
    expect(reviewTeamName("a\u0000b")).toEqual({ ok: false, reason: "control_char" });
    expect(reviewTeamName(88)).toEqual({ ok: false, reason: "not_string" });
    expect(reviewTeamName(undefined)).toEqual({ ok: false, reason: "not_string" });
  });

  it("keeps the badge range to the server's existing contract", () => {
    expect([1, 12, 24].every(reviewBadge)).toBe(true);
    expect([0, 25, 1.5, "1", null].some(reviewBadge)).toBe(false);
  });
});
