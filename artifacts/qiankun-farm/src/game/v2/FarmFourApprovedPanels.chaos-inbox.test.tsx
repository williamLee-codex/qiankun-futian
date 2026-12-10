// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {CultivationArtPanel} from "./FarmFourApprovedPanels";
import type {Plot} from "../types";
const legacy=vi.fn();
const props={open:true,close:vi.fn(),busy:false,
 plots:[{id:5,name:"黑金晶土",unlocked:true,state:"empty",maxSeeds:2} as Plot],
 count:()=>1, quantity:()=>1,setQuantity:vi.fn(),buy:vi.fn(),sow:vi.fn(),manage:vi.fn(),quick:vi.fn(),
 labels:{} as Parameters<typeof CultivationArtPanel>[0]["labels"],chaosPending:2,claimChaos:legacy};
afterEach(()=>{cleanup();legacy.mockClear();});
it("keeps the original 72-hour direct claim when mail mode is not enabled",()=>{
 render(<CultivationArtPanel {...props}/>);
 expect(screen.getByText("每 72 小時可領")).toBeTruthy();
 fireEvent.click(screen.getByRole("button",{name:"領取混沌種子"}));
 expect(legacy).toHaveBeenCalledTimes(1);
});
it("routes an activated ordinary-cycle reward to Inbox without a legacy warehouse claim",()=>{
 const args={...props,chaosInbox:true};
 render(<CultivationArtPanel {...args}/>);
 const link=screen.getByRole("link",{name:"前往站內信領取混沌種子"});
 expect(link.getAttribute("href")).toBe("/inbox");
 expect(link.getAttribute("target")).toBe("_top");
 expect(screen.queryByRole("button",{name:"領取混沌種子"})).toBeNull();
 expect(screen.getByText("每 72 小時寄送")).toBeTruthy();
 expect(legacy).not.toHaveBeenCalled();
});
