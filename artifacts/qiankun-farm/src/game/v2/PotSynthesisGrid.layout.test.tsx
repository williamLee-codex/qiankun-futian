// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, within, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { POT_GRADES } from "./potRuntime";
import { PotSynthesisGrid } from "./PotSynthesisGrid";
import type { WorkshopWarehouse } from "./workshopRuntime";

const empty = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
const makeWarehouse = (): WorkshopWarehouse => ({
  seeds: {...empty}, crops: {...empty},
  workshop: {
    pots: [{ id: "preview", species: 6, grade: "仙", displayed: true, acquiredAt: 1 }],
    decor: [], potGallery: {}, decorGallery: {}, materials: { 蘊靈砂: 99, 九霄玉髓: 99 },
  },
});
const wallet = async () => ({ coins: 1000 });
const execute = async () => true;
afterEach(cleanup);
describe("responsive synthesis recipe details", () => {
  it("puts the brief in the top left, original artwork in the top right, and keeps details and larger action below", async () => {
    render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute} />);
    await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /混沌晶華 仙階盆栽，持有/ }));
    const recipe = within(screen.getByRole("complementary", { name: "選中配方" }));
    const summary = within(recipe.getByRole("group", { name: "盆栽簡介" }));
    expect(summary.getByRole("heading", { name: /混沌晶華.*仙階盆栽/ })).toBeTruthy();
    expect(summary.getByText("持有 1 盆")).toBeTruthy();
    expect(summary.getByText("靈韻 +24")).toBeTruthy();
    expect(summary.getByText(/首次取得圖鑑獎勵/)).toBeTruthy();
    expect(summary.getByRole("list", { name: "合成所需材料" })).toBeTruthy();
    const art = within(recipe.getByRole("group", { name: "所選盆栽原圖" }));
    expect(art.getByRole("img").getAttribute("src")).toMatch(/\/images\/plants\/6-5\.webp$/);
    const details = within(recipe.getByRole("group", { name: "詳細說明與合成" }));
    expect(details.getByLabelText("盆栽作用")).toBeTruthy();
    expect(details.queryByRole("list", { name: "合成所需材料" })).toBeNull();
    expect(details.queryByText(/首次取得圖鑑獎勵/)).toBeNull();
    expect(details.getByRole("button", { name: "合成仙階盆栽" }).closest(".pot-recipe-actions")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /混沌晶華 靈植，持有/ }));
    expect(summary.getByText("持有 0 株靈植")).toBeTruthy();
    expect(details.getByRole("button", { name: "查看黃階合成配方" })).toBeTruthy();
  });
  it("shows approved display effects and full original image for each of the 36 pots", async () => {
    const expected = [
      [1,2,3,5,8,12], [1,2,3,5,8,12], [1,2,3,5,8,12],
      [2,4,6,10,16,24], [2,4,6,10,16,24], [3,6,9,15,24,36],
    ];
    render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute} />);
    await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
    const recipe = within(screen.getByRole("complementary", { name: "選中配方" }));
    const buttons = screen.getAllByRole("button", { name: /持有/ });
    for (const land of FARM_V2_LANDS) for (const [index, grade] of POT_GRADES.entries()) {
      const choice = buttons.find(b => b.getAttribute("aria-label")?.startsWith(land.cropName + " " + grade + "階盆栽，持有"));
      expect(choice).toBeDefined();
      fireEvent.click(choice!);
      const bonus = expected[land.id - 1][index];
      const summary = within(recipe.getByRole("group", { name: "盆栽簡介" }));
      expect(summary.getByText("靈韻 +" + bonus)).toBeTruthy();
      expect(recipe.getByRole("img").getAttribute("src")).toMatch(new RegExp(`/images/plants/${land.id}-${index+1}\\.webp$`));
    }
  }, 15000);

  it("keeps the name, art, benefits, material, displayed-pot choice, reward and final action in reading order", async () => {
    render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute} />);
    const choices = within(screen.getByRole("complementary", { name: "選中配方" }));
    await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /混沌晶華 神階盆栽，持有/ }));
    const ordered = [
      choices.getByRole("heading", { name: /混沌晶華.*神階盆栽/ }),
      choices.getByText(/首次取得圖鑑獎勵/),
      choices.getByRole("list", { name: "合成所需材料" }),
      choices.getByRole("img"),
      choices.getByLabelText("盆栽作用"),
      choices.getByRole("checkbox"),
      choices.getByRole("status"),
      choices.getByRole("button", { name: "合成神階盆栽" }),
    ];
    for (let i = 1; i < ordered.length; i++) expect(ordered[i - 1].compareDocumentPosition(ordered[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const materials = within(choices.getByRole("list", { name: "合成所需材料" }));
    expect(materials.getByText("0 / 2")).toBeTruthy();
    fireEvent.click(choices.getByRole("checkbox"));
    expect(materials.getByText("1 / 2")).toBeTruthy();
    expect(materials.getByText("99 / 10")).toBeTruthy();
    expect(materials.getByText("1000 / 600")).toBeTruthy();
  });
});

it("shows the displayed Chaos Crystal's server cycle rather than the selected recipe grade", async () => {
  const chaosCrystalCycle = { status:"ready" as const, displayedGrade:"仙" as const,
    remainingActiveMs:37*3600000, completedCycles:1, pendingCycles:0, deliveredCycles:0,
    cycleRewards:{chaosSeeds:3,earthPotVouchers:0},
  };
  const {rerender}=render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet}
    transact={execute} chaosCrystalCycle={chaosCrystalCycle} />);
  await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
  expect(screen.getByLabelText("盆栽作用").textContent).not.toContain("720");
  fireEvent.click(screen.getByRole("button", {name:/混沌晶華 黃階盆栽/}));
  const effect=screen.getByLabelText("盆栽作用");
  expect(effect.textContent).toContain("仙階展示｜剩 37 小時");
  expect(effect.textContent).toContain("種子 ×3・地級券 ×0");
  expect(effect.textContent).toContain("累積 720 小時寄站內信");
  const shown = screen.getByRole("button", { name: "混沌晶華 仙階盆栽，持有 1，展示中" });
  expect(within(shown).getByText("展示中")).toBeTruthy();
  expect(shown.getAttribute("aria-pressed")).toBe("false");
  expect(effect.textContent).not.toContain("好友上限");
  rerender(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute}
    chaosCrystalCycle={{...chaosCrystalCycle,displayedGrade:null,cycleRewards:null}} />);
  expect(effect.textContent).toContain("暫停｜剩 37 小時");
  expect(effect.textContent).not.toContain("種子 ×3");
});
