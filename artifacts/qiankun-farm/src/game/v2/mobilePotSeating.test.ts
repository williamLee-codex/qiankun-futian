import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOBILE_POT_VISIBLE_FOOT } from "./mobilePotPedestals";
import { MOBILE_DECK_LABEL_Y, MOBILE_DECK_VISIBLE_INLAY, MOBILE_DECK_VISIBLE_INLAY_X, SCENE_LAYOUTS } from "./sceneInteractionRuntime";

const css = readFileSync(new URL("./farmSceneInteraction.css", import.meta.url), "utf8");
describe("mobile plant seating on original illustrated stands",()=>{
  it("moves the sign post tip onto the mossy rim without moving the six stands or desktop sign",()=>{
    const source=(r:typeof SCENE_LAYOUTS.mobile.potEntry)=>[r.x*9.41,r.y*16.72,r.w*9.41,r.h*16.72].map(Math.round);
    expect(source(SCENE_LAYOUTS.mobile.potEntry)).toEqual([694,659,61,64]);
    expect(SCENE_LAYOUTS.mobile.pots.map(source)).toEqual([
      [350,678,52,88],[394,692,52,88],[445,706,52,88],[555,706,52,88],[602,693,52,88],[642,672,52,88],
    ]);
    expect(SCENE_LAYOUTS.desktop.potEntry).toEqual({x:68.4,y:23.7,w:6.2,h:5.8});
    expect(css).toMatch(/button\.farm-v2-pot-entry\s*\{[^}]*translate:\s*-49%\s+-98\.8%/);
  });
  it("centres the firm pot foot, not trailing transparent aura, inside the stand top face",()=>{
    expect(MOBILE_POT_VISIBLE_FOOT.flat()).toHaveLength(36);
    for(const [x,y] of MOBILE_POT_VISIBLE_FOOT.flat()){
      expect(x).toBeGreaterThanOrEqual(49);
      expect(x).toBeLessThanOrEqual(52);
      expect(y).toBeGreaterThan(85);
      expect(y).toBeLessThan(93);
    }
    expect(MOBILE_POT_VISIBLE_FOOT[4][4][1]).toBeLessThan(89);
    expect(MOBILE_POT_VISIBLE_FOOT[5][5][1]).toBeLessThan(91);
    expect(MOBILE_DECK_VISIBLE_INLAY_X).toBe(50);
    expect(MOBILE_DECK_VISIBLE_INLAY).toBeCloseTo(84.67,2);
    expect(css).toMatch(/platform-pot:has\(> img\)::before\s*\{[^}]*left:var\(--mobile-pot-inlay-x\); top:var\(--mobile-pot-inlay-y\)/);
  });
  it("uses thinner smaller mobile-only captions with enough vertical stagger",()=>{
    expect(css).toMatch(/mobile \.farm-v2-canvas\.exterior \.farm-v2-platform-pot small\s*\{[^}]*font-size:\s*clamp\(6px,\s*1\.7vw,\s*7\.5px\)[^}]*font-weight:\s*500/);
    expect(MOBILE_DECK_LABEL_Y.map(n=>Math.round((n-100)*.88))).toEqual([4,8,13,13,8,5]);
  });
});
