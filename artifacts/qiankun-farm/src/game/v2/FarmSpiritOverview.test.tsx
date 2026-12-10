// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import { FarmFieldBonusBoard } from "./FarmFieldBonusBoard";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { mapServerLands } from "./farmV2SceneAdapter";

afterEach(cleanup);
const warehouse = createEmptyFarmWarehouse();
const untilMs = Date.now() + 3_600_000;
const snapshot = { active:{id:"尋星犬" as const,untilMs}, fixedYieldEnabled:true,
  fields:[{id:1 as const,percent:10 as const,estimate:22,cropAt:1000}] };

it("replaces the four original descriptions with the approved abilities and genuine release status",()=>{
  render(<FarmWorkshopPanel tab="靈寵" warehouse={warehouse} busy={false} transact={async()=>true} spiritOverview={snapshot}/>);
  const profile = ()=>screen.getByLabelText(/靈獸新版能力/);
  expect(profile().textContent).toContain("播種時 10% 機率不扣種子");
  expect(profile().textContent).toContain("前五田收成 +10%");
  expect(profile().textContent).toContain("尚未啟用");
  for (const [label,ability] of [["辟邪狻猊","被好友借運時，作物損失減少 30%"],["噬時諦聽","主動借運有 50% 機率取得 2 倍作物"],["乾坤麒麟","前五田收成 +15%"]]) {
    fireEvent.click(screen.getByRole("button",{name:label}));
    expect(profile().textContent).toContain(ability);
  }
  expect(screen.queryByAltText(/正式能力說明圖/)).toBeNull();
});

it("shows the verified spirit yield and its actual field estimate; unknown or expired status must not add production", () => {
  const plots=mapServerLands([1,2,3,4,5,6].map(landId=>({landId, lifecycle:landId===1?"GROWING":"EMPTY", accessActive:true,
    plantedQuantity:landId===1?20:0, plantedAt:landId===1?1000:null, maturesAt:landId===1?untilMs:null})));
  const settings = {open:true,onOpenChange:()=>{},onReturnFocus:()=>{},warehouse,plots,firstEntered:0};
  const {rerender}=render(<FarmFieldBonusBoard {...settings} spiritOverview={snapshot}/>);
  expect(screen.getByText("靈獸加成")).toBeTruthy();
  const table=screen.getByRole("table");
  const one=within(table).getByRole("row",{name:/翡翠凡土/});
  expect(one.textContent).toContain("22");
  expect(within(table).getByRole("row",{name:/黑金晶土/}).textContent).not.toContain("+10%");
  rerender(<FarmFieldBonusBoard {...settings} spiritOverview={{...snapshot,active:{...snapshot.active,untilMs:1}}}/>);
  expect(one.textContent).not.toContain("22");
  rerender(<FarmFieldBonusBoard {...settings} />);
  expect(screen.getByText("尚無已確認的靈獸加成")).toBeTruthy();
});
