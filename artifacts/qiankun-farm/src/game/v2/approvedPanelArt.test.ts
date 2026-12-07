import { test, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (relative: string) =>
  readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");

// Approved artwork must stay wired to the live UI. Commit 0cf5c6d deleted the
// 30-day sign-in panel <img> and replaced it with plain text buttons; these
// guards make that regression fail instead of silently shipping.
test("approved 30-day sign-in panel art renders inside the live sign-in dialog", () => {
  const view = read("game/v2/FarmV2AuthenticatedView.tsx");
  expect(view).toContain("images/farm/30-day-signin-panel.png");
});

test("sign-in dialog exposes all 30 claimable cells over the approved panel", () => {
  const view = read("game/v2/FarmV2AuthenticatedView.tsx");
  expect(view).toContain("signInRewards.map");
  expect(view).toContain("claimSignInMakeup");
  expect(view).toContain("claimSignInPerfect");
});

test("approved newcomer and first-purchase panel art stay wired", () => {
  const view = read("game/v2/FarmV2AuthenticatedView.tsx");
  const newcomer = read("game/v2/FarmNewbieBoost.tsx");
  expect(newcomer).toContain("images/farm/newcomer-6x-panel.png");
  expect(view).toContain("<FarmFirstPurchaseRewards");
});

test("first-purchase renders the approved plan art, day art and both layouts", () => {
  const source = read("game/v2/FarmFirstPurchaseRewards.tsx");
  expect(source).toContain("first-purchase/${plan}.png");
  expect(source).toContain("first-purchase/daily/${plan}-${day}.png");
  expect(source).toContain('matchMedia("(min-width:900px)")');
  for (const id of ['id:"A"', 'id:"B"', 'id:"C"']) expect(source).toContain(id);
});

test("the cultivation panel prices every pack from the canonical seed table", () => {
  const panel = read("game/v2/FarmFourApprovedPanels.tsx");
  expect(panel).toContain("getSeedPack(id as FarmLandId)");
  expect(panel).toContain("${n*seed.price} 金幣");
  expect(panel).toContain("共 ${n*seed.quantity} 顆");
  expect(panel).not.toContain("購買一包種子（1 金幣）");
});

test("the farmer panel shows the recharge hint only before qualification", () => {
  const panel = read("game/v2/FarmFourApprovedPanels.tsx");
  expect(panel).toContain("{!entitled && <p className=\"farm-four-mobile-eligibility\">儲值滿999水晶獲得</p>}");
});

test("the seven-stage sign-in rewards stay wired to the reward preview", () => {
  const v21 = read("game/v2/FarmSignInV21Panel.tsx");
  const preview = read("game/v2/FarmSignInRewardPreview.tsx");
  const view = read("game/v2/FarmV2AuthenticatedView.tsx");
  expect(v21).toContain("FarmSignInRewardPreview");
  expect(v21).toContain("progress.rewardSnapshot.daily");
  expect(preview).toContain('aria-label="每日獎勵"');
  expect(preview).toContain("data.daily.map");
  expect(preview).toContain("perfectKeys");
  expect(view).toContain("signInRewards.map");
});
