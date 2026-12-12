// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {FarmFieldBonusBoard} from "./FarmFieldBonusBoard";
import type {WorkshopWarehouse} from "./workshopRuntime";

const warehouse={seeds:{1:0,2:0,3:0,4:0,5:0,6:0},crops:{1:0,2:0,3:0,4:0,5:0,6:0}} satisfies WorkshopWarehouse;
const props={open:true,onOpenChange:vi.fn(),onReturnFocus:vi.fn(),warehouse,plots:[],firstEntered:null};
afterEach(cleanup);
it("shows the two original art files in the existing dialog without inventing an eighth bonus",()=>{
 const {baseElement}=render(<FarmFieldBonusBoard {...props}/>);
 const bg=baseElement.querySelector<HTMLImageElement>("[data-farm-bonus-art] img")!;
 expect(bg.getAttribute("src")).toMatch(/bonus-board\/desktop\.webp$/);
 expect(bg.parentElement?.querySelector("source")?.getAttribute("srcset")).toMatch(/bonus-board\/mobile\.webp$/);
 fireEvent.load(bg);
 const api=screen.getByRole("dialog",{name:"福田加成"});
 const buttons=within(api).getAllByRole("button",{name:/^查看/});
 expect(buttons).toHaveLength(8);
 expect(within(api).getByRole("button",{name:/現有種植排程/})).toBeTruthy();
 expect(within(api).getByRole("table")).toBeTruthy();
 expect(within(api).getAllByRole("row")).toHaveLength(7);
 fireEvent.click(within(api).getByRole("button",{name:/查看活動加成/}));
 expect(within(api).getByText("活動加成")).toBeTruthy();
 fireEvent.click(within(api).getByRole("button",{name:"返回加成儀錶板"}));
 expect(within(api).getByRole("button",{name:/查看活動加成/})).toBeTruthy();
});
it("keeps live data readable if the user-supplied art does not load",()=>{
 const {baseElement}=render(<FarmFieldBonusBoard {...props}/>);
 const bg=baseElement.querySelector<HTMLImageElement>("[data-farm-bonus-art] img")!;
 expect(bg).not.toBeNull();
 fireEvent.error(bg);
 expect(screen.getByRole("table",{name:"六田原始和加成後數值"})).toBeTruthy();
 expect(screen.getByText("活動加成")).toBeTruthy();
});
