// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {FarmWorkshopPanel} from "./FarmWorkshopPanel";
import type {WorkshopWarehouse} from "./workshopRuntime";

afterEach(()=>{cleanup();vi.restoreAllMocks();});
it("preserves the existing DF001–18 shop only, with original prices and actual purchase command",()=>{
  const transact=vi.fn(async()=>true);
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(true);
  const warehouse={seeds:{},crops:{}} as unknown as WorkshopWarehouse;
  render(<FarmWorkshopPanel tab="洞府" warehouse={warehouse} busy={false} transact={transact}/>);
  fireEvent.click(screen.getByText("陳設商店（V2）"));
  const store=screen.getByRole("region",{name:"原有陳設商品"});
  const first=within(store).getByRole("button",{name:"購買青石蒲團"});
  expect(first.closest("article")?.querySelector("img")?.getAttribute("src")).toContain("/linlang/DF001.webp");
  expect(within(store).getByText("88 金幣",{exact:true})).toBeTruthy();
  expect(within(store).getAllByRole("button",{name:/購買/})).toHaveLength(6);
  fireEvent.click(first);
  expect(confirm).toHaveBeenCalledExactlyOnceWith("購買青石蒲團，成本88金幣；首次圖鑑獎勵30金幣。");
  expect(transact).toHaveBeenCalledExactlyOnceWith({kind:"buyDecor",catalogId:"DF001"});
  const next=within(store).getByRole("button",{name:"下一頁商品"});
  fireEvent.click(next);fireEvent.click(next);
  expect(within(store).getByRole("button",{name:"購買雲隱仙亭"})).toBeTruthy();
  expect((next as HTMLButtonElement).disabled).toBe(true);
  expect(within(store).queryByRole("button",{name:"購買星軌天儀"})).toBeNull();
});
