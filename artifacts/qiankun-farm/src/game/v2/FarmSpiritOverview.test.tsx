// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import { FarmFieldBonusBoard } from "./FarmFieldBonusBoard";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";
import { mapServerLands } from "./farmV2SceneAdapter";
import { parseFarmSpiritOverview } from "./farmSpiritOverview";

afterEach(cleanup);
const warehouse = createEmptyFarmWarehouse();
const cropAt = Date.now();
const untilMs = cropAt + 3_600_000;
const snapshot = { active:{id:"尋星犬" as const,untilMs}, fixedYieldEnabled:true,
  fields:[{id:1 as const,percent:10 as const,estimate:22,cropAt}] };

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

it("shows only the two server-enabled chances and respects their active window", () => {
  const owned = ["尋星犬", "噬時諦聽", "乾坤麒麟"] as const;
  const overview = {active:{id:"噬時諦聽" as const,untilMs}, owned, fixedYieldEnabled:true, fields:[]};
  const settings = {tab:"靈寵",warehouse,busy:false,transact:async()=>true};
  const {rerender} = render(<FarmWorkshopPanel {...settings} spiritOverview={overview}/>);
  const choose = (pet: string) => fireEvent.click(screen.getByRole("button",{name:pet}));
  const ability = (name: string) => within(screen.getByLabelText(/靈獸新版能力/)).getByText(name).closest("li")!.textContent;
  const borrow = "主動借運有 50% 機率取得 2 倍作物";
  const extra = "黃至天級盆栽合成有 10% 機率多得 1 盆";
  choose("噬時諦聽");
  expect(ability(borrow)).toContain("尚未啟用");
  const enabled = {...overview,revisedChanceEnabled:true};
  rerender(<FarmWorkshopPanel {...settings} spiritOverview={enabled}/>);
  expect(ability(borrow)).toContain("生效中");
  choose("乾坤麒麟");
  expect(ability(extra)).toContain("上陣時生效");
  rerender(<FarmWorkshopPanel {...settings} spiritOverview={{...enabled,active:{id:"乾坤麒麟",untilMs}}}/>);
  expect(ability(extra)).toContain("生效中");
  rerender(<FarmWorkshopPanel {...settings} spiritOverview={{...enabled,active:{id:"乾坤麒麟",untilMs:1}}}/>);
  expect(ability(extra)).toContain("上陣時生效");
  choose("尋星犬");
  expect(ability("播種時 10% 機率不扣種子")).toContain("尚未啟用");
});

it("only accepts a boolean released-chance marker", () => {
  const enabled = {...snapshot,revisedChanceEnabled:true};
  expect(parseFarmSpiritOverview(enabled)).toEqual(enabled);
  expect(parseFarmSpiritOverview({...enabled,revisedChanceEnabled:false})).not.toBeNull();
  expect(parseFarmSpiritOverview({...enabled,revisedChanceEnabled:"true"})).toBeNull();
});

it("shows the verified spirit yield and its actual field estimate; unknown or expired status must not add production", () => {
  const plots=mapServerLands([1,2,3,4,5,6].map(landId=>({landId, lifecycle:landId===1?"GROWING":"EMPTY", accessActive:true,
    plantedQuantity:landId===1?20:0, plantedAt:landId===1?cropAt:null, maturesAt:landId===1?untilMs+22_000:null})));
  const settings = {open:true,onOpenChange:()=>{},onReturnFocus:()=>{},warehouse,plots,firstEntered:0};
  const {rerender}=render(<FarmFieldBonusBoard {...settings} spiritOverview={snapshot}/>);
  expect(screen.getByText("靈獸加成")).toBeTruthy();
  const table=screen.getByRole("table");
  const one=within(table).getByRole("row",{name:/翡翠凡土/});
  const yieldCell = () => within(one).getAllByRole("cell").at(-1)!;
  expect(yieldCell().textContent).toMatch(/20\s*→\s*22\s*株/);
  expect(within(table).getByRole("row",{name:/黑金晶土/}).textContent).not.toContain("+10%");
  rerender(<FarmFieldBonusBoard {...settings} spiritOverview={{...snapshot,active:{...snapshot.active,untilMs:1}}}/>);
  expect(yieldCell().textContent).toMatch(/20\s*→\s*20\s*株/);
  rerender(<FarmFieldBonusBoard {...settings} />);
  expect(screen.getByText("尚無已確認的靈獸加成")).toBeTruthy();
});

it("does not show borrow protection without a current server-confirmed effect", () => {
  const settings = { open: true, onOpenChange: () => {}, onReturnFocus: () => {}, warehouse,
    plots: [], firstEntered: 0 };
  const guardian = {active:{id:"辟邪狻猊" as const,untilMs},fixedYieldEnabled:false,fields:[]};
  const { rerender } = render(<FarmFieldBonusBoard {...settings} spiritOverview={guardian} />);
  expect(screen.queryByText(/借運減損 30%/)).toBeNull();
  expect(screen.getByText(/借運減損未確認/)).toBeTruthy();
  rerender(<FarmFieldBonusBoard {...settings} spiritOverview={{ ...guardian, borrowProtectionPercent: 30 }} />);
  expect(screen.getByText(/借運減損 30%/)).toBeTruthy();
  rerender(<FarmFieldBonusBoard {...settings} spiritOverview={{
    ...guardian, active:{...guardian.active,untilMs:1}, borrowProtectionPercent:30,
  }} />);
  expect(screen.queryByText(/借運減損 30%/)).toBeNull();
  expect(screen.getByText("目前沒有靈獸上陣")).toBeTruthy();
});

it("lets an explicit server rest state replace the legacy countdown and ownership", () => {
  const pets = { owned: ["尋星犬"], activePetId: "尋星犬", activeUntil: untilMs };
  const settings = {tab:"靈寵",warehouse,busy:false,transact:async()=>true,pets};
  const { rerender } = render(<FarmWorkshopPanel {...settings} />);
  expect(screen.getByText("守護中")).toBeTruthy();
  const current = { active:null, owned:["辟邪狻猊" as const], fixedYieldEnabled:false, fields:[], borrowProtectionPercent:0 as const };
  rerender(<FarmWorkshopPanel {...settings} spiritOverview={current} />);
  expect(screen.queryByText("守護中")).toBeNull();
  expect(screen.getByText("尚未取得")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name:"辟邪狻猊"}));
  expect(screen.getByText("休息中")).toBeTruthy();
});

it("rejects contradictory ownership or borrow protection while accepting legacy snapshots", () => {
  expect(parseFarmSpiritOverview(snapshot)).toEqual(snapshot);
  expect(parseFarmSpiritOverview({ ...snapshot, owned: ["辟邪狻猊"] })).toBeNull();
  expect(parseFarmSpiritOverview({ ...snapshot, owned: ["尋星犬", "尋星犬"] })).toBeNull();
  expect(parseFarmSpiritOverview({ ...snapshot, borrowProtectionPercent: 30 })).toBeNull();
  const guardian = { active: { id: "辟邪狻猊", untilMs }, owned:["辟邪狻猊"],
    borrowProtectionPercent: 30, fixedYieldEnabled: false, fields:[] };
  expect(parseFarmSpiritOverview(guardian)).toEqual(guardian);
});
