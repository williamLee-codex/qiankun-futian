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
  it("shows the certified ability and next-rank comparison separately from existing cave Lingyun for all 36 pots", async () => {
    const cave = [
      [1,2,3,5,8,12], [1,2,3,5,8,12], [1,2,3,5,8,12],
      [2,4,6,10,16,24], [2,4,6,10,16,24], [3,6,9,15,24,36],
    ];
    const rows = [
      ["第 1～3 田生長速度", ["+1%", "+3%", "+6%", "+10%", "+15%", "+25%"]],
      ["第 4～6 田生長速度", ["+1%", "+3%", "+6%", "+10%", "+15%", "+25%"]],
      ["好友上限", ["+5", "+10", "+15", "+20", "+30", "+50"]],
      ["第 1～3 田產量", ["+1%", "+3%", "+6%", "+10%", "+15%", "+25%"]],
      ["第 4～6 田產量", ["+1%", "+3%", "+6%", "+10%", "+15%", "+25%"]],
      ["混沌種子／隨機地級盆栽符", ["1／0", "1／1", "2／0", "2／2", "3／0", "3／3"]],
    ] as const;
    render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute} />);
    await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
    const recipe = within(screen.getByRole("complementary", { name: "選中配方" }));
    const buttons = screen.getAllByRole("button", { name: /持有/ });
    for (const land of FARM_V2_LANDS) for (const [index, grade] of POT_GRADES.entries()) {
      const choice = buttons.find(b => b.getAttribute("aria-label")?.startsWith(land.cropName + " " + grade + "階盆栽，持有"));
      expect(choice).toBeDefined();
      fireEvent.click(choice!);
      const effect = recipe.getByLabelText("盆栽作用");
      const [label, values] = rows[land.id - 1];
      expect(effect.textContent).toContain(label);
      expect(effect.textContent?.includes("好友上限")).toBe(land.id === 3);
      expect(within(effect).getByLabelText(/^本階/).textContent).toBe(grade + "階 " + values[index]);
      const comparison = within(effect).queryByLabelText(/^下一階/);
      if (index < 5) expect(comparison?.textContent).toBe(POT_GRADES[index+1] + "階 " + values[index+1]);
      else {
        expect(comparison).toBeNull();
        expect(effect.textContent).toContain("已達最高階");
      }
      expect(effect.textContent).toContain("洞府靈韻 +" + cave[land.id - 1][index]);
      expect(effect.textContent).toContain("核定值・尚未啟用");
      expect(effect.textContent?.includes("720 小時")).toBe(land.id === 6);
      expect(effect.textContent).not.toContain("剩餘");
      expect(recipe.getByRole("img").getAttribute("src")).toMatch(new RegExp("/images/plants/" + land.id + "-" + (index+1) + "\\.webp$"));
    }
  }, 15000);

  it("does not present other pot effects as enabled just because one is confirmed by the server", async () => {
    render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute} enabledPotAbilities={[3]} />);
    await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
    expect(screen.getByLabelText("盆栽作用").textContent).toContain("核定值・尚未啟用");
    fireEvent.click(screen.getByRole("button", { name: /赤血參 黃階盆栽，持有/ }));
    expect(screen.getByLabelText("盆栽作用").textContent).toContain("展示時生效");
    expect(screen.getByLabelText("盆栽作用").textContent).not.toContain("尚未啟用");
  });

  it("keeps the name, art, benefits, material, displayed-pot choice, reward and final action in reading order", async () => {
    render(<PotSynthesisGrid warehouse={makeWarehouse()} busy={false} readWallet={wallet} transact={execute} />);
    const choices = within(screen.getByRole("complementary", { name: "選中配方" }));
    await waitFor(() => expect(screen.queryByText(/確認中 \/ 3/)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /混沌晶華 神階盆栽，持有/ }));
    const ordered = [
      choices.getByRole("heading", { name: /混沌晶華.*神階盆栽/ }),
      choices.getByRole("img"),
      choices.getByLabelText("盆栽作用"),
      choices.getByRole("list", { name: "合成所需材料" }),
      choices.getByRole("checkbox"),
      choices.getByText(/首次取得圖鑑獎勵/),
      choices.getByRole("status"),
      choices.getByRole("button", { name: "合成神階盆栽" }),
    ];
    for (let i = 1; i < ordered.length; i++) expect(ordered[i - 1].compareDocumentPosition(ordered[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const materials = within(ordered[3]);
    expect(materials.getByText("0 / 2")).toBeTruthy();
    fireEvent.click(choices.getByRole("checkbox"));
    expect(materials.getByText("1 / 2")).toBeTruthy();
    expect(materials.getByText("99 / 10")).toBeTruthy();
    expect(materials.getByText("1000 / 600")).toBeTruthy();
  });
});
