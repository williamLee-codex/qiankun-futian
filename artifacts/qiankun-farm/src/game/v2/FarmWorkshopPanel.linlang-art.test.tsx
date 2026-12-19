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
  expect(first.closest("article")?.querySelector("img")?.getAttribute("src")).toContain("/decor/DF001.png");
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

it("checks every released store portrait, exact confirmed price and purchase command over all three pages",()=>{
  const transact=vi.fn(async()=>true);
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(true);
  const warehouse={seeds:{},crops:{}} as unknown as WorkshopWarehouse;
  render(<FarmWorkshopPanel tab="洞府" warehouse={warehouse} busy={false} transact={transact}/>);
  fireEvent.click(screen.getByText("陳設商店（V2）"));
  const store=screen.getByRole("region",{name:"原有陳設商品"});
  const names=["青石蒲團","素木茶案","青竹盆景","靈火香爐","青銅仙燈","丹霞葫蘆架","蒼松石景","七弦古琴","紫晶靈簇","青鋒劍架","玄玉書案","桃花靈木","青石流水景","聚靈陣盤","月華奇石","翠竹聽風境","月影靈泉","雲隱仙亭"];
  const prices=[88,188,288,588,888,1288,1888,2888,3888,5888,6888,7888,8888,9888,11888,13888,15888,18888];
  for(let i=0;i<names.length;i++){
    if(i>0&&i%6===0)fireEvent.click(within(store).getByRole("button",{name:"下一頁商品"}));
    const btn=within(store).getByRole("button",{name:"購買"+names[i]});
    const id="DF"+String(i+1).padStart(3,"0");
    const article=btn.closest("article")!;
    expect(article.querySelector("img")?.getAttribute("src")).toContain("/decor/"+id+".png");
    expect(within(article).getByText(prices[i]+" 金幣",{exact:true})).toBeTruthy();
    fireEvent.click(btn);
    expect(confirm).toHaveBeenLastCalledWith(`購買${names[i]}，成本${prices[i]}金幣；首次圖鑑獎勵30金幣。`);
    expect(transact).toHaveBeenLastCalledWith({kind:"buyDecor",catalogId:id});
  }
  expect(transact).toHaveBeenCalledTimes(18);
  expect((within(store).getByRole("button",{name:"下一頁商品"}) as HTMLButtonElement).disabled).toBe(true);
});
