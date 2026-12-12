// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const now = Date.UTC(2026,11,12,12);
function media(desktop:boolean){
  vi.stubGlobal("matchMedia", () => ({ matches:desktop,addEventListener(){},removeEventListener(){} }));
}

for(const desktop of [true,false]){
  it(`opens the existing formation panel only from the original inner rune (${desktop?"desktop":"mobile"})`,()=>{
    media(desktop);
    const onSection=vi.fn(), onFormationOpen=vi.fn();
    const {container}=render(<FarmSceneInteractionLayer plots={[]} state={{pots:[],decor:[],
      activeFormation:"FORMATION_PREMIUM_V2",activeFormationExpiresAt:null}}
      ownerLabel="我的福田" busy={false} onSection={onSection} onFormationOpen={onFormationOpen}/>);
    const exterior=container.querySelector(".farm-v2-canvas.exterior");
    const art=exterior?.querySelector(".farm-v2-formation-gate");
    expect(art?.querySelector("img")?.getAttribute("src")).toMatch(/taixu-red-galaxy-approved\.png$/);
    expect(art?.getAttribute("aria-hidden")).toBe("true");
    expect(exterior?.querySelector(".farm-v2-formation")).toBeNull();
    expect(exterior?.textContent).not.toContain("太虛星河大陣激活");
    expect(screen.queryByRole("button",{name:"靈陣"})).toBeNull();
    fireEvent.click(art!.querySelector("img")!);
    expect(onSection).not.toHaveBeenCalled();
    expect(onFormationOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"進入洞府"}));
    const inner=screen.getByRole("button",{name:"靈陣"});
    expect(inner.textContent).toBe("激活中");
    expect(inner.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(inner);
    expect(onFormationOpen).toHaveBeenCalledExactlyOnceWith(inner);
    expect(onSection).not.toHaveBeenCalled();
  });
}

it.each([
  ["empty",null,null,"未激活"],
  ["expired","FORMATION_PREMIUM_V2",now-1,"未激活"],
  ["active","FORMATION_XUANLING_188",now+60_000,"激活中"],
] as const)("reports %s status in the cave",(_,activeFormation,activeFormationExpiresAt,expected)=>{
  vi.useFakeTimers({now}); media(true);
  render(<FarmSceneInteractionLayer plots={[]} state={{pots:[],decor:[],activeFormation,activeFormationExpiresAt}}
    ownerLabel="我的福田" busy={false} startInCave/>);
  expect(screen.getByRole("button",{name:"靈陣"}).textContent).toBe(expected);
});

it("shows an inert cave status to friends without opening the owner's formation panel",()=>{
  media(false);
  const onFormationOpen=vi.fn();
  render(<FarmSceneInteractionLayer plots={[]} state={{pots:[],decor:[],activeFormation:"FORMATION_JIUXIAO_288"}}
    ownerLabel="好友福田" busy={false} startInCave readOnly onFormationOpen={onFormationOpen}/>);
  expect(screen.queryByRole("button",{name:"靈陣"})).toBeNull();
  fireEvent.click(screen.getByText("激活中",{exact:true}));
  expect(onFormationOpen).not.toHaveBeenCalled();
});
