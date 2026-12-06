// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { FarmSignInRewardPreview } from "./FarmSignInRewardPreview";

it("renders all snapshot rewards, separate period totals and per-cell attendance", () => {
  render(<FarmSignInRewardPreview
    data={{
      cycleNumber: 37,
      completedCycles: 36,
      makeupCreditsAvailable: 2,
      signedDays: [1, 2],
      makeupDays: [2],
      daily: Array.from({ length: 30 }, (_, index) => ({
        day: index + 1, item: index === 29 ? "random_pot" : "coins",
        grade: index === 29 ? "immortal" : undefined, quantity: index === 29 ? 1 : 25,
      })),
      perfectCycleNumber: 36,
      perfect: { coins: 750, crystals: 10, spirit_sand: 8, jade_marrow: 8, perfect_attendance_badge: 1 },
    }}
    rewardLabel={(item, grade) => grade ?? item}
    rewardIcon={() => <img alt="" src="/test-reward.png" />}
  />);
  const daily = within(screen.getByRole("list", { name: "每日獎勵" }));
  expect(daily.getAllByRole("listitem")).toHaveLength(30);
  expect(daily.getByLabelText("第 30 天，immortal ×1")).toBeTruthy();
  expect(daily.getByLabelText("已簽到")).toBeTruthy();
  expect(daily.getByLabelText("已補簽")).toBeTruthy();
  expect(screen.getByText("第 37 期")).toBeTruthy();
  expect(screen.getByText("累積全勤 36 次")).toBeTruthy();
  expect(screen.getByText("剩餘補簽 2 次")).toBeTruthy();
  const perfect = within(screen.getByRole("complementary", { name: "全勤獎勵" }));
  expect(perfect.getByRole("heading").textContent).toBe("第 36 期全勤獎勵");
  expect(perfect.getAllByRole("listitem")).toHaveLength(5);
  expect(perfect.getByLabelText("coins ×750")).toBeTruthy();
  expect(perfect.getByLabelText("crystals ×10")).toBeTruthy();
});
