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

  it("keeps the exterior guardian below the cave entry and separates its hotspot", () => {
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
    expect(scene).toContain('farm-v2-hotspot-label farm-v2-formation-scene-label');
    expect(scene).toContain('{FORMATION_NAMES[props.state.activeFormation] ?? "洞府護陣"}激活</span>');
    const hotspotStart = scene.indexOf('className="farm-v2-formation"');
    const hotspot = scene.slice(hotspotStart, scene.indexOf("</button>", hotspotStart));
    expect(hotspot).not.toContain("<img");
    expect(hotspot).toContain('section("護陣")');
    expect(hotspot).toContain("position(layout.taixuPlatform)");
    expect(hotspot).toContain('clipPath: "ellipse(50% 50%)"');
    expect(hotspot).toContain("position(layout.formation)");
    expect(scene).not.toContain("farm-v2-cave-formation");
  });

  it("labels the hotspot using the equipped formation rather than a hard-coded tier", () => {
    expect(scene).toContain('FORMATION_NAMES[props.state.activeFormation]');
    expect(scene).not.toContain('aria-label={`太虛星河大陣，');
  });
});

it("keeps desktop placements and anchors the mobile pots and sign on the stone", () => {
  const coords = (r: typeof SCENE_LAYOUTS.mobile.potEntry) => [r.x,r.y,r.w,r.h];
  const mobilePixels = (r: typeof SCENE_LAYOUTS.mobile.potEntry) =>
    coords(r).map((n,i) => Math.round(n * (i % 2 === 0 ? 941 : 1672) / 100));
  expect(SCENE_LAYOUTS.mobile.pots.map(mobilePixels)).toEqual([
    [358,663,52,88],[400,644,52,88],[442,663,52,88],[542,663,52,88],[581,644,52,88],[618,660,52,88],
  ]);
  expect(SCENE_LAYOUTS.desktop.pots.map(coords)).toEqual([
    [34.5,28.5,4.5,5],[40.3,29.7,4.5,5],[45.7,30.7,4.5,5],[60.1,30.7,4.5,5],[65.8,29.7,4.5,5],[71.5,28.5,4.5,5],
  ]);
  expect(mobilePixels(SCENE_LAYOUTS.mobile.potEntry)).toEqual([661,667,61,64]);
  expect(coords(SCENE_LAYOUTS.desktop.potEntry)).toEqual([68.4,23.7,6.2,5.8]);
});

it("centers only the Taixu label on the staircase and keeps the effect art fixed", () => {
  expect(SCENE_LAYOUTS.mobile.taixuLabelCenterX).toBe(52.3);
  expect(SCENE_LAYOUTS.desktop.taixuLabelCenterX).toBe(53.6);
  expect(SCENE_LAYOUTS.mobile.taixuPlatform).toEqual({x:38.15,y:36.3,w:31.2,h:6.15});
  expect(SCENE_LAYOUTS.desktop.taixuPlatform).toEqual({x:39.45,y:24.65,w:32.5,h:6.75});
  expect(scene).toContain('style={props.state.activeFormation === "FORMATION_PREMIUM_V2"');
});
