// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { FarmSignInV21Panel } from "./FarmSignInV21Panel";
import type { SignInSnapshot } from "../../signInBridge";

afterEach(cleanup);

const daily = [
  { day: 1, item: "coins", quantity: 50 },
  { day: 2, item: "spirit_sand", quantity: 1 },
  { day: 3, item: "instant_harvest", quantity: 1 },
  { day: 4, item: "double_harvest", quantity: 1 },
  { day: 5, item: "farm_protection_1h", quantity: 1 },
  { day: 6, item: "jade_marrow", quantity: 1 },
  { day: 7, item: "yellow_upgrade", quantity: 1 },
  { day: 8, item: "mystic_upgrade", quantity: 1 },
  { day: 9, item: "random_pot", quantity: 1, grade: "yellow" },
  { day: 10, item: "crystals", quantity: 3 },
];
const snapshot: SignInSnapshot = {
  status: "ok", cycleNumber: 1, cycleDay: 6, signedDays: [1, 2, 3, 4, 5], makeupDays: [],
  todayClaimable: true, todayClaimDay: 6, makeupCreditsAvailable: 0, nextMakeupDay: null,
  makeupClaimable: false, perfectAttendanceReady: false, perfectAttendanceClaimed: false,
  progress: {
    cycleNumber: 1, completedCycles: 0, perfectCycleNumber: null,
    rewardSnapshot: { version: "2.1", daily },
    perfect: { coins: 200, crystals: 3, spirit_sand: 2, jade_marrow: 2, perfect_attendance_badge: 1 },
  },
};

describe("簽到獎勵圖示", () => {
  it("uses the existing item images instead of generic icons", () => {
    const { container } = render(
      <FarmSignInV21Panel snapshot={snapshot} busy={false} onToday={() => {}} onMakeup={() => {}} onPerfect={() => {}} onClose={() => {}} />,
    );
    const sources = Array.from(container.querySelectorAll("img")).map(img => img.getAttribute("src") ?? "");
    for (const file of ["reward-coins.webp", "spirit-sand.webp", "instant-harvest.webp", "double-harvest.webp",
      "farm-protection-1h.webp", "jade-marrow.webp", "yellow-upgrade.webp", "mystic-upgrade.webp", "random-yellow-pot.webp"]) {
      expect(sources.some(src => src.endsWith(`images/farm/items/${file}`))).toBe(true);
    }
  });

  it("keeps the sign-in button enabled on the unsigned day", () => {
    const { getByRole } = render(
      <FarmSignInV21Panel snapshot={snapshot} busy={false} onToday={() => {}} onMakeup={() => {}} onPerfect={() => {}} onClose={() => {}} />,
    );
    expect((getByRole("button", { name: "簽到" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
