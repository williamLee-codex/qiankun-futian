// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const measured = [[350,666],[400,682],[451,690],[550,690],[600,682],[646,666]] as const;
it("follows the front outer arc on mobile, opens the central path, and keeps the sign clear", () => {
  vi.stubGlobal("matchMedia",() => ({matches:false,addEventListener(){},removeEventListener(){}}));
  const {container}=render(<FarmSceneInteractionLayer ownerLabel="福田" plots={[]} state={{pots:[],decor:[],activeFormation:null}} busy={false}/>);
  const pots=[...container.querySelectorAll<HTMLButtonElement>("[data-pedestal-species]")];
  expect(pots).toHaveLength(6);
  const ys = pots.map(pot => parseFloat(pot.style.top) * 1672 / 100);
  expect(ys[0]).toBeLessThan(ys[1]);
  expect(ys[1]).toBeLessThan(ys[2]);
  expect(ys[2]).toBeCloseTo(ys[3],1);
  expect(ys[3]).toBeGreaterThan(ys[4]);
  expect(ys[4]).toBeGreaterThan(ys[5]);
  const xs = pots.map(pot => parseFloat(pot.style.left) * 941 / 100);
  expect(xs[3] - xs[2]).toBeGreaterThan(90);
  for (let i=0;i<pots.length;i++){
    expect(parseFloat(pots[i].style.left)*941/100).toBeCloseTo(measured[i][0],1);
    expect(parseFloat(pots[i].style.top)*1672/100).toBeCloseTo(measured[i][1],1);
  }
  const sign=screen.getByRole("button",{name:"盆栽合成"}) as HTMLButtonElement;
  expect(parseFloat(sign.style.left)*941/100).toBeCloseTo(704,1);
  expect(parseFloat(sign.style.top)*1672/100).toBeCloseTo(658,1);
});

it("keeps the six original desktop positions and the existing synthesis control", () => {
  vi.stubGlobal("matchMedia",() => ({matches:true,addEventListener(){},removeEventListener(){}}));
  const {container}=render(<FarmSceneInteractionLayer ownerLabel="福田" plots={[]} state={{pots:[],decor:[],activeFormation:null}} busy={false}/>);
  const pots=[...container.querySelectorAll<HTMLButtonElement>("[data-pedestal-species]")];
  expect(pots.map(p=>[p.style.left,p.style.top])).toEqual([
    ["34.5%","28.5%"],["40.3%","29.7%"],["45.7%","30.7%"],
    ["60.1%","30.7%"],["65.8%","29.7%"],["71.5%","28.5%"],
  ]);
  const sign=screen.getByRole("button",{name:"盆栽合成"}) as HTMLButtonElement;
  expect([sign.style.left,sign.style.top]).toEqual(["68.4%","23.7%"]);
});
