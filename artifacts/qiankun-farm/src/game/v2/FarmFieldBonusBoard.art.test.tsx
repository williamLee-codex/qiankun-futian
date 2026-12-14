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

const screenshotFields=[4,6,8,10,12,60].map((hours,i)=>{
 const growth=i<3?23:21;
 return {id:i+1,carry:0,nextMs:Math.ceil(hours*3_600_000*100/(100+growth)),
  exactPlants:[2560,1280,768,512,384,118][i],
  planter:{growth:i<3?3:1,harvest:0},nonNewbie:{growth,harvest:0},spirit:0};
});

it("lists verified first-three and last-three speed percentages without touching the six durations or yield",()=>{
 const {baseElement}=render(<FarmFieldBonusBoard {...props} harvestCarryOverview={{active:true,fields:screenshotFields}}/>);
 fireEvent.load(baseElement.querySelector("[data-farm-bonus-art] img")!);
 const dialog=screen.getByRole("dialog",{name:"福田加成"});
 const totals=within(dialog).getByLabelText("目前生效的總加成");
 expect(within(totals).getByText("1～3 +23%")).toBeTruthy();
 expect(within(totals).getByText("4～6 +21%")).toBeTruthy();
 expect(within(totals).queryByText("依各田")).toBeNull();
 expect(within(totals).getByText("1～5 +28%")).toBeTruthy();
 expect(within(totals).getByText("6 +18%")).toBeTruthy();
 expect(within(dialog).getByText("3時15分8秒")).toBeTruthy();
 expect(within(dialog).getByText("49時35分13秒")).toBeTruthy();
 expect(within(dialog).getByText("25.6",{exact:true})).toBeTruthy();
 fireEvent.click(within(dialog).getByRole("button",{name:/查看現有種植排程/}));
 expect(within(dialog).getByText("成熟速度：1～3田 +23%；4～6田 +21%")).toBeTruthy();
});

it("does not claim a total speed if authoritative rate and duration disagree",()=>{
 const fields=screenshotFields.map(field=>field.id===3?{...field,nextMs:field.nextMs+1}:field);
 const {baseElement}=render(<FarmFieldBonusBoard {...props} harvestCarryOverview={{active:true,fields}}/>);
 fireEvent.load(baseElement.querySelector("[data-farm-bonus-art] img")!);
 const totals=screen.getByLabelText("目前生效的總加成");
 expect(within(totals).getByText("—")).toBeTruthy();
 expect(within(totals).queryByText("1～3 +23%")).toBeNull();
});

it("uses one percentage if all six verified speed rates match",()=>{
 const fields=screenshotFields.map((field,i)=>({...field,nonNewbie:{growth:23,harvest:0},
  nextMs:Math.ceil([4,6,8,10,12,60][i]*3_600_000*100/123)}));
 const {baseElement}=render(<FarmFieldBonusBoard {...props} harvestCarryOverview={{active:true,fields}}/>);
 fireEvent.load(baseElement.querySelector("[data-farm-bonus-art] img")!);
 expect(within(screen.getByLabelText("目前生效的總加成")).getByText("+23%")).toBeTruthy();
});

it("uses the exact server harvest projection, including already-counted bonuses, but never adds prior fractional carry",()=>{
 const yields=[20,10,6,4,3,1];
 const fields=screenshotFields.map((field,i)=>({...field,
  carry:99,exactPlants:yields[i]*600,nonNewbie:{...field.nonNewbie,harvest:0}}));
 const {baseElement}=render(<FarmFieldBonusBoard {...props} harvestCarryOverview={{active:true,fields}}/>);
 fireEvent.load(baseElement.querySelector("[data-farm-bonus-art] img")!);
 expect(within(screen.getByLabelText("目前生效的總加成")).getByText("+500%")).toBeTruthy();
 expect(screen.getByText("120",{exact:true})).toBeTruthy();
});

it("keeps a trustworthy speed and leaves invalid harvest percentages unfilled",()=>{
 const fields=screenshotFields.map(field=>field.id===2?{...field,exactPlants:field.exactPlants+1}:field);
 const {baseElement}=render(<FarmFieldBonusBoard {...props} harvestCarryOverview={{active:true,fields}}/>);
 fireEvent.load(baseElement.querySelector("[data-farm-bonus-art] img")!);
 const total=screen.getByLabelText("目前生效的總加成");
 expect(within(total).getByText("—")).toBeTruthy();
 expect(within(total).getByText("1～3 +23%")).toBeTruthy();
 expect(within(total).queryByText("+28%")).toBeNull();
});
