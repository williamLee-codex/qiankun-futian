// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(["desktop", "mobile"])("keeps only the names and removes the single guardian halo on expiry (%s)", (layout) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T12:36:00Z"));
  vi.stubGlobal("matchMedia", () => ({matches:layout==="desktop", addEventListener(){}, removeEventListener(){}}));
  const onPetSelect=vi.fn();
  const {container} = render(<FarmSceneInteractionLayer plots={[]} ownerLabel="驗收" busy={false} onPetSelect={onPetSelect}
    state={{pots:[],decor:[],activeFormation:null,pets:{owned:["尋星犬","辟邪狻猊","噬時諦聽"],activePetId:"尋星犬",activeUntil:Date.now()+2000}}}/>);
  const pets=[...container.querySelectorAll(".farm-v2-pet")];
  expect(pets.map(p=>p.querySelector(".farm-v2-hotspot-label")?.textContent)).toEqual(["尋星犬","辟邪狻猊","噬時諦聽","乾坤麒麟"]);
  const button=screen.getByRole("button",{name:"尋星犬"});
  fireEvent.click(button);
  expect(onPetSelect).toHaveBeenCalledExactlyOnceWith("尋星犬");
  expect(container.querySelectorAll(".farm-v2-pet-guard-halo")).toHaveLength(1);
  expect(pets[0].querySelector(".farm-v2-pet-guard-halo")).not.toBeNull();
  act(()=>{vi.advanceTimersByTime(1999)});
  expect(container.querySelectorAll(".farm-v2-pet-guard-halo")).toHaveLength(1);
  act(()=>{vi.advanceTimersByTime(1)});
  expect(container.querySelectorAll(".farm-v2-pet-guard-halo")).toHaveLength(0);
  expect(screen.getByRole("button",{name:"尋星犬"})).toBe(button);
});
