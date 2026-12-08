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
    for (const layout of Object.values(SCENE_LAYOUTS)) {
      expect(layout.formationDisplay.y).toBeGreaterThan(layout.cave.y + layout.cave.h);
      const display = layout.formationDisplay;
      const frontPlatform = layout.pots.slice(2, 4);
      expect(display.x).toBeGreaterThan(frontPlatform[0].x - 2);
      expect(display.x + display.w).toBeLessThan(frontPlatform[1].x + frontPlatform[1].w + 2);
      expect(display.y + display.h).toBeLessThan(Math.max(...frontPlatform.map((pot) => pot.y + pot.h)));
      expect(display.h).toBeLessThan(5);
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
    expect(scene.slice(hotspotStart, scene.indexOf("</button>", hotspotStart))).not.toContain("<img");
    expect(scene).toContain('onClick={() => section("護陣")}');
    expect(scene).not.toContain("farm-v2-cave-formation");
  });

  it("labels the hotspot using the equipped formation rather than a hard-coded tier", () => {
    expect(scene).toContain('FORMATION_NAMES[props.state.activeFormation]');
    expect(scene).not.toContain('aria-label={`太虛星河大陣，');
  });
});
