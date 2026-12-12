// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const measured = [[358,663],[400,644],[442,663],[542,663],[581,644],[618,660]] as const;
it("puts the six mobile planter bases on the clear cave stone and the sign beyond the sixth", () => {
  vi.stubGlobal("matchMedia",() => ({matches:false,addEventListener(){},removeEventListener(){}}));
  const {container}=render(<FarmSceneInteractionLayer ownerLabel="福田" plots={[]} state={{pots:[],decor:[],activeFormation:null}} busy={false}/>);
  const pots=[...container.querySelectorAll<HTMLButtonElement>("[data-pedestal-species]")];
  expect(pots).toHaveLength(6);
  for (let i=0;i<pots.length;i++){
    expect(parseFloat(pots[i].style.left)*941/100).toBeCloseTo(measured[i][0],1);
    expect(parseFloat(pots[i].style.top)*1672/100).toBeCloseTo(measured[i][1],1);
  }
  const sign=screen.getByRole("button",{name:"盆栽合成"}) as HTMLButtonElement;
  expect(parseFloat(sign.style.left)*941/100).toBeCloseTo(661,1);
  expect(parseFloat(sign.style.top)*1672/100).toBeCloseTo(667,1);
});
