 // @vitest-environment jsdom
import {fireEvent,render,within} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {FarmSignInV21Panel} from "./FarmSignInV21Panel";
import type {SignInSnapshot} from "../../signInBridge";
it("prepares the mobile calendar art without replacing live reward values or handlers",()=>{
 const snapshot={
   todayClaimable:true,makeupClaimable:true,nextMakeupDay:2,makeupCreditsAvailable:1,
   signedDays:[1,2],makeupDays:[2],perfectAttendanceReady:true,
   progress:{cycleNumber:2,completedCycles:0,rewardSnapshot:{daily:[
     {day:1,item:"coins",quantity:17},{day:2,item:"double_harvest",quantity:3},
     {day:3,item:"random_pot",grade:"earth",quantity:2}]},
     perfect:{coins:200,crystals:3,spirit_sand:2,jade_marrow:2,perfect_attendance_badge:1}},
 } as unknown as SignInSnapshot;
 const onToday=vi.fn(),onMakeup=vi.fn(),onPerfect=vi.fn(),onClose=vi.fn();
 const {container}=render(<FarmSignInV21Panel snapshot={snapshot} busy={false} {...{onToday,onMakeup,onPerfect,onClose}}/>);
 const mobile=within(container.querySelector<HTMLElement>(".farm-signin-mobile-layout")!);
 const daily=mobile.getByRole("list",{name:"每日獎勵"});
 const first=within(daily).getByRole("listitem",{name:"第 1 天，金幣 ×17"});
 expect(first.querySelector(".farm-signin-mobile-art")?.getAttribute("src")).toMatch(/reward-coins\.webp$/);
 expect(first.querySelector(".farm-signin-day-line .farm-signin-mark")?.getAttribute("aria-label")).toBe("已簽到");
 const second=within(daily).getByRole("listitem",{name:"第 2 天，收成雙倍符 ×3"});
 expect(second.querySelector(".farm-signin-day-line .farm-signin-mark.makeup")?.textContent).toBe("補");
 expect(second.querySelector(".farm-signin-mobile-art")?.getAttribute("src")).toMatch(/double-harvest\.webp$/);
 expect(container.querySelector(".farm-signin-mobile-title-art")).not.toBeNull();
 for(const label of [/^簽到$/,/^補簽/,/^領取全勤$/,/^關閉$/]) fireEvent.click(mobile.getByRole("button",{name:label}));
 expect(onToday).toHaveBeenCalledTimes(1);expect(onMakeup).toHaveBeenCalledWith(2);
 expect(onPerfect).toHaveBeenCalledTimes(1);expect(onClose).toHaveBeenCalledTimes(1);
});

it("keeps the approved desktop artwork with the live 30-day rewards", () => {
 const snapshot = {
  status:"ok", cycleDay:3, todayClaimable:true, makeupClaimable:true,
  nextMakeupDay:4, makeupCreditsAvailable:2, signedDays:[1], makeupDays:[2],
  perfectAttendanceReady:true,
  progress:{cycleNumber:37, completedCycles:36, perfectCycleNumber:36,
   rewardSnapshot:{version:"2.1",daily:Array.from({length:30},(_,i)=>({
    day:i+1, item:i===29?"random_pot":"crystals", quantity:i+4,
    ...(i===29?{grade:"immortal"}:{}),
   }))}, perfect:{coins:1000,crystals:12,spirit_sand:10,jade_marrow:10,perfect_attendance_badge:1}},
 } satisfies SignInSnapshot;
 const onToday=vi.fn(),onMakeup=vi.fn(),onPerfect=vi.fn(),onClose=vi.fn();
 const {container}=render(<FarmSignInV21Panel snapshot={snapshot} busy={false} {...{onToday,onMakeup,onPerfect,onClose}}/>);
 const desktop=container.querySelector<HTMLElement>(".farm-signin-desktop-art")!;
 expect(desktop?.querySelector("img")?.getAttribute("src")).toMatch(/30-day-signin-panel\.png$/);
 expect(desktop.querySelectorAll(".farm-signin-art-day")).toHaveLength(30);
 expect(desktop.querySelector(".farm-signin-mark:not(.makeup)")).not.toBeNull();
 expect(desktop.querySelector(".farm-signin-mark.makeup")).not.toBeNull();
 expect(within(desktop).getByRole("listitem",{name:"第 30 天，隨機仙級盆栽 ×33"}).querySelector("img")?.getAttribute("src")).toMatch(/1-5\.webp$/);
 expect(within(desktop).getByText("第 36 期全勤獎勵")).toBeTruthy();
 expect(within(desktop).getByRole("listitem",{name:"水晶 ×12"}).querySelector("[data-reward-art]")).not.toBeNull();
 fireEvent.click(within(desktop).getByRole("button",{name:"第 3 天簽到"}));
 fireEvent.click(within(desktop).getByRole("button",{name:"補簽第 4 天"}));
 fireEvent.click(within(desktop).getByRole("button",{name:"領取全勤獎勵"}));
 expect(onToday).toHaveBeenCalledOnce();expect(onMakeup).toHaveBeenCalledWith(4);expect(onPerfect).toHaveBeenCalledOnce();
 expect(container.querySelector(".farm-signin-mobile-layout svg.lucide")).toBeNull();
});
