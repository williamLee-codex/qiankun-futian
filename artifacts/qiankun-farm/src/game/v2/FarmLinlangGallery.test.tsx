// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {FarmLinlangGallery} from "./FarmLinlangGallery";
import type {WorkshopWarehouse} from "./workshopRuntime";
afterEach(cleanup);
it("paginates all 50, uses names only in accessible markup with the original nameplate, and exposes no acquisition",async()=>{
 const warehouse={workshop:{decorGallery:{DF001:8,DF030:9}}} as unknown as WorkshopWarehouse;
 render(<FarmLinlangGallery warehouse={warehouse} open={true} onOpenChange={vi.fn()} />);
 const gallery=screen.getByRole("dialog",{name:"琳琅閣"});
 expect(within(gallery).getByText("已收藏 1／50")).toBeTruthy();
 expect(within(gallery).getByRole("button",{name:"查看青石蒲團"}).textContent).toContain("已收藏");
 expect(within(gallery).queryByText("青石蒲團")).toBeNull();
 fireEvent.click(within(gallery).getByRole("button",{name:"查看青石蒲團"}));
 expect(within(gallery).getByRole("img",{name:"青石蒲團"})).toBeTruthy();
 expect(within(gallery).queryByText("青石蒲團")).toBeNull();
 fireEvent.click(within(gallery).getByRole("button",{name:"返回圖鑑"}));
 const ids=new Set<string>();
 for(let i=1;i<=5;i++){
   const button=within(gallery).getByRole("button",{name:new RegExp(`SERIES ${i}`)});
   fireEvent.click(button);
   expect(button.getAttribute("aria-pressed")).toBe("true");
   expect(within(gallery).getByRole("button",{name:"上一頁"})).toHaveProperty("disabled",true);
   const first=Array.from(gallery.querySelectorAll("[data-id]")).map(el=>el.getAttribute("data-id")!);
   expect(first).toHaveLength(6);
   first.forEach(id=>ids.add(id));
   fireEvent.click(within(gallery).getByRole("button",{name:"下一頁"}));
   const second=Array.from(gallery.querySelectorAll("[data-id]")).map(el=>el.getAttribute("data-id")!);
   expect(second).toHaveLength(4);
   second.forEach(id=>ids.add(id));
   expect(within(gallery).getByRole("button",{name:"下一頁"})).toHaveProperty("disabled",true);
 }
 expect(ids.size).toBe(50);
 const last=within(gallery).getByRole("button",{name:"查看諸天仙境"});
 expect(last.textContent).toBe("未開放取得");
 fireEvent.click(last);
 expect(within(gallery).getByRole("img",{name:"諸天仙境"})).toBeTruthy();
 expect(within(gallery).queryByRole("button",{name:/購買|領取|兌換/})).toBeNull();
 expect(within(gallery).queryByText(/0 金幣|免費/)).toBeNull();
 fireEvent.click(within(gallery).getByRole("button",{name:"返回圖鑑"}));
 expect(within(gallery).getByRole("button",{name:"查看諸天仙境"})).toBeTruthy();
});
