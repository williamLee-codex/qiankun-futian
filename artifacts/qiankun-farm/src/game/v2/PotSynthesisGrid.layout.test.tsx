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
    expect(summary.queryByText("靈韻 +24")).toBeNull();
    expect(summary.getByText(/首次取得圖鑑獎勵/)).toBeTruthy();
    expect(summary.getByRole("list", { name: "合成所需材料" })).toBeTruthy();
    const art = within(recipe.getByRole("group", { name: "所選盆栽原圖" }));
    expect(art.getByRole("img").getAttribute("src")).toMatch(/\/images\/plants\/6-5\.webp$/);
    const details = within(recipe.getByRole("group", { name: "詳細說明與合成" }));
    expect(details.getByText(/展示功效：混沌種子與隨機地級盆栽符/)).toBeTruthy();
    expect(details.getByText(/累計展示 720 小時，站內信發放/)).toBeTruthy();
    const current=within(details.getByRole("group",{name:"目前展示"}));
    expect(current.getByText("仙階")).toBeTruthy();
    expect(current.getByText("種子 3 顆、盆栽符 0 張")).toBeTruthy();
    expect(current.getByText("靈韻 +24")).toBeTruthy();
    expect(details.queryByText(/靈韻合計上限/)).toBeNull();
    expect(details.queryByRole("list", { name: "合成所需材料" })).toBeNull();
    expect(details.queryByText(/首次取得圖鑑獎勵/)).toBeNull();
    expect(details.getByRole("button", { name: "合成仙階盆栽" }).closest(".pot-recipe-actions")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /混沌晶華 靈植，持有/ }));
    expect(summary.getByText("持有 0 株靈植")).toBeTruthy();
    expect(details.getByRole("button", { name: "查看黃階合成配方" })).toBeTruthy();
  });
  it("shows approved display effects and full original image for each of the 36 pots", async () => {
    const effects = [
      [1,3,6,10,15,25], [1,3,6,10,15,25], [5,10,15,20,30,50],
      [1,3,6,10,15,25], [1,3,6,10,15,25], [1,1,2,2,3,3],
    ];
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
      expect(summary.queryByText("靈韻 +" + bonus)).toBeNull();
      const visibleEffect = within(recipe.getByRole("group",{name:"合成後品階"}));
      expect(visibleEffect.getByText(grade+"階")).toBeTruthy();
      expect(visibleEffect.getByText(new RegExp((land.id === 6 ? "^種子 " : "^[+-]") + effects[land.id-1][index]))).toBeTruthy();
      expect(visibleEffect.getByText("靈韻 +" + bonus)).toBeTruthy();
      expect(recipe.getByRole("img").getAttribute("src")).toMatch(new RegExp(`/images/plants/${land.id}-${index+1}\\.webp$`));
    }
  }, 15000);

  it("keeps the name, art, benefits, material, automatic display handling, reward and final action in reading order", async () => {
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
      choices.getByRole("status"),
      choices.getByRole("button", { name: "合成神階盆栽" }),
    ];
    for (let i = 1; i < ordered.length; i++) expect(ordered[i - 1].compareDocumentPosition(ordered[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const materials = within(choices.getByRole("list", { name: "合成所需材料" }));
    expect(choices.queryByRole("checkbox")).toBeNull();
    expect(materials.getByText("1 / 2")).toBeTruthy();
    expect(materials.getByText("99 / 10")).toBeTruthy();
    expect(materials.getByText("1000 / 600")).toBeTruthy();
  });
});

it("shows actual display timer while delivery is paused and never guesses it for other planters", async () => {
  const view=render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute}
    chaosCrystalCycle={{status:"ready",displayedGrade:"仙",remainingActiveMs:20*3600000,mailDelivery:"paused"}} />);
  expect(screen.queryByText("寄信暫停，已寄可領")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:/混沌晶華 仙階盆栽/}));
  expect(screen.getByText("寄信暫停，已寄可領")).toBeTruthy();
  expect(screen.getByText("仙階展示・剩 20 小時")).toBeTruthy();
  view.rerender(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute}
    chaosCrystalCycle={{status:"ready",displayedGrade:"仙",remainingActiveMs:20*3600000,mailDelivery:"unknown"}} />);
  expect(screen.getByText("寄信狀態未確認")).toBeTruthy();
  expect(screen.queryByText("累計展示 720 小時，站內信發放")).toBeNull();
});
