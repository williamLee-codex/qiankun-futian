// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
import type { Plot, CropId } from "../types";
import type { PotAsset } from "./workshopRuntime";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// Coordinates measured on the approved desktop and mobile artwork, in source pixels.
// Do not reuse the production anchor calculation as the test oracle.
const EXPECTED = {
  desktop: { size: [1215, 1295], front: [[410,742], [632.5,745.5], [861,743.5], [361.5,899], [638.5,898], [916,899.5]], pot: ["61.8%","30.7%"] },
  mobile: { size: [941,1672], front: [[282,1017.5], [479,1017.5], [677.5,1017], [236.5,1186], [481,1188], [724.5,1187]], pot: ["60%","37.5%"] },
} as const;
const cropIds: CropId[] = ["feicui","youying","yaozi","yaojin","zhusha","heijin"];
function renderScene(device: keyof typeof EXPECTED) {
  vi.stubGlobal("matchMedia", () => ({ matches: device === "desktop", addEventListener() {}, removeEventListener() {} }));
  const plots: Plot[] = cropIds.map((cropId,id) => ({
    id, name: cropId, unlocked: true, unlockCoins: null, unlockCrystals: null, state: id % 2 ? "growing" : "ready",
    plantCount: 2, growthEndTime: Date.now()+30*60_000, maxSeeds: 2, cropId, cropName: cropId, seedName: cropId,
    cropEmoji: "", harvestCount: 2, seedBuyRate: "", growthHours: 1, yieldCrystal: false, readyAt: null, borrowable: false,
  }));
  const pots: PotAsset[] = cropIds.map((_,i) => ({ id: "sample-"+i, species: (i+1) as PotAsset["species"], grade: "黃", acquiredAt: 0, displayed: true }));
  return render(<FarmSceneInteractionLayer plots={plots} state={{ pots, decor: [], activeFormation: null }} ownerLabel="Test" busy={false}/>);
}

describe("Farm V2 scene alignment", () => {
  for (const device of ["desktop","mobile"] as const) {
    it("centers both lines on the front edge of each plot on "+device, () => {
      const { container } = renderScene(device);
      const captions = [...container.querySelectorAll<HTMLElement>(".farm-v2-land-label-layer > .farm-v2-land-caption")];
      const { size: [w,h], front } = EXPECTED[device];
      expect(captions).toHaveLength(6);
      captions.forEach((caption,i) => {
        const [x,y] = front[i];
        expect(parseFloat(caption.style.left)/100*w).toBeCloseTo(x,3);
        expect(parseFloat(caption.style.top)/100*h).toBeCloseTo(y,3);
        expect(caption.children).toHaveLength(2);
        expect(caption.children[0].tagName).toBe("STRONG");
        expect(caption.children[1].textContent).toMatch(i % 2 ? /生長中/ : /成熟・2株/);
      });
    });
    it("moves only the fourth pot and label left of production, without moving a pedestal on "+device, () => {
      const { container } = renderScene(device);
      const buttons = [...container.querySelectorAll<HTMLButtonElement>(".farm-v2-platform-pot")];
      expect(buttons).toHaveLength(6);
      const selected = buttons[3];
      expect([selected.style.left, selected.style.top]).toEqual(EXPECTED[device].pot);
      expect(buttons.map(b => b.style.getPropertyValue("--farm-tianshu-seat-x"))).toEqual(["","","",device === "desktop" ? "4.7116%" : "1.7116%","",""]);
      expect(buttons.map(b => b.style.getPropertyValue("--farm-tianshu-seat-y"))).toEqual(["","","",device === "desktop" ? "-1.9268%" : "-1.1772%","",""]);
      expect(selected.querySelector("img")?.getAttribute("style")).toContain("--farm-tianshu-foot-y: 92.4479%");
      expect(selected.querySelector("img")?.getAttribute("style")).toContain("--farm-tianshu-foot-x: 49.8047%");
      buttons.forEach(b => {
        expect(b.querySelector("span.farm-v2-approved-pedestal")?.getAttribute("style")).toMatch(/flower-pedestal\.png/);
        expect(b.querySelector("img")).not.toBeNull();
        expect(b.querySelector("small")?.textContent).toBeTruthy();
      });
    });
  }
});
