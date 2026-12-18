 // @vitest-environment jsdom
import {fireEvent,render,screen,within} from "@testing-library/react";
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
 const daily=screen.getByRole("list",{name:"每日獎勵"});
 const first=within(daily).getByRole("listitem",{name:"第 1 天，金幣 ×17"});
 expect(first.querySelector(".farm-signin-mobile-art")?.getAttribute("src")).toMatch(/reward-coins\.webp$/);
 expect(first.querySelector(".farm-signin-day-line .farm-signin-mark")?.getAttribute("aria-label")).toBe("已簽到");
 const second=within(daily).getByRole("listitem",{name:"第 2 天，收成雙倍符 ×3"});
 expect(second.querySelector(".farm-signin-day-line .farm-signin-mark.makeup")?.textContent).toBe("補");
 expect(second.querySelector(".farm-signin-mobile-art")?.getAttribute("src")).toMatch(/double-harvest\.webp$/);
 expect(container.querySelector(".farm-signin-mobile-title-art")).not.toBeNull();
 for(const label of [/^簽到$/,/^補簽/,/^領取全勤$/,/^關閉$/]) fireEvent.click(screen.getByRole("button",{name:label}));
 expect(onToday).toHaveBeenCalledTimes(1);expect(onMakeup).toHaveBeenCalledWith(2);
 expect(onPerfect).toHaveBeenCalledTimes(1);expect(onClose).toHaveBeenCalledTimes(1);
});
