import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SCENE_LAYOUTS } from "./sceneInteractionRuntime";
import { formationArtwork } from "./formationArtwork";

const scene = readFileSync(new URL("./FarmSceneInteractionLayer.tsx", import.meta.url), "utf8");

describe("Farm V2 formation scene regression", () => {
  it("uses each distinct approved original, without an unrelated fallback", () => {
    expect(formationArtwork("FORMATION_JIUXIAO_288")).toMatch(/jiuxiao-eight-gates-approved\.png$/);
    expect(formationArtwork("FORMATION_PREMIUM_V2")).toMatch(/taixu-red-galaxy-approved\.png$/);
    expect(formationArtwork("FORMATION_XUANLING_188")).toMatch(/xuanling-purple-orb-approved\.png$/);
    expect(formationArtwork("UNKNOWN")).toBeNull();
  });

  it("keeps the decorative exterior guardian in its exact preexisting location", () => {
    const guardianAnchors = [[42,36.85,23.5,4.85],[44.4,24.95,22.6,4.8]];
    for (const [i,layout] of Object.values(SCENE_LAYOUTS).entries()) {
      const display = layout.formationDisplay;
      const platform = layout.taixuPlatform;
      // The approved guardian is anchored to the scene, not to the movable pots.
      expect([display.x,display.y,display.w,display.h]).toEqual(guardianAnchors[i]);
      expect(display.y).toBeGreaterThan(layout.cave.y + layout.cave.h);
      expect(display.x).toBeGreaterThan(platform.x);
      expect(display.x + display.w).toBeLessThan(platform.x + platform.w);
      expect(display.y + display.h).toBeLessThan(platform.y + platform.h);
    }
    expect(scene).toContain('layout.taixuPlatform : layout.formationDisplay');
    for (const layout of Object.values(SCENE_LAYOUTS)) {
      expect(layout.taixuPlatform.y).toBeGreaterThan(layout.cave.y + layout.cave.h);
      expect(layout.taixuPlatform.w).toBeGreaterThan(layout.formationDisplay.w);
      expect(layout.taixuPlatform.h).toBeGreaterThan(layout.formationDisplay.h);
    }
    expect(scene).toContain('className="farm-v2-formation-gate" aria-hidden="true"');
    expect(scene).not.toContain('farm-v2-formation-scene-label');
    expect(scene).not.toContain('className="farm-v2-formation"');
  });
});

it("keeps desktop placements and anchors the mobile pots and sign on the stone", () => {
  const coords = (r: typeof SCENE_LAYOUTS.mobile.potEntry) => [r.x,r.y,r.w,r.h];
  const mobilePixels = (r: typeof SCENE_LAYOUTS.mobile.potEntry) =>
    coords(r).map((n,i) => Math.round(n * (i % 2 === 0 ? 941 : 1672) / 100));
  expect(SCENE_LAYOUTS.mobile.pots.map(mobilePixels)).toEqual([
    [350,678,52,88],[394,692,52,88],[445,706,52,88],[555,706,52,88],[602,693,52,88],[642,672,52,88],
  ]);
  expect(SCENE_LAYOUTS.desktop.pots.map(coords)).toEqual([
    [34.5,28.5,4.5,5],[40.3,29.7,4.5,5],[45.7,30.7,4.5,5],[60.1,30.7,4.5,5],[65.8,29.7,4.5,5],[71.5,28.5,4.5,5],
  ]);
  expect(mobilePixels(SCENE_LAYOUTS.mobile.potEntry)).toEqual([694,659,61,64]);
  expect(coords(SCENE_LAYOUTS.desktop.potEntry)).toEqual([68.4,23.7,6.2,5.8]);
});

it("keeps the Taixu effect art fixed while the outer caption is removed", () => {
  expect(SCENE_LAYOUTS.mobile.taixuPlatform).toEqual({x:38.15,y:36.3,w:31.2,h:6.15});
  expect(SCENE_LAYOUTS.desktop.taixuPlatform).toEqual({x:39.45,y:24.65,w:32.5,h:6.75});
  expect(scene).toContain('activeFormation === "FORMATION_PREMIUM_V2" ? layout.taixuPlatform');
});
