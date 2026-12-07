import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const scene = readFileSync(new URL("./FarmSceneInteractionLayer.tsx", import.meta.url), "utf8");

describe("Farm V2 formation scene regression", () => {
  it("keeps the formation management hotspot without painting the oversized fixed art", () => {
    expect(scene).toContain('className="farm-v2-formation"');
    expect(scene).toContain('onClick={() => section("護陣")}');
    // The exterior hotspot stays artwork-free; the formation is only painted
    // inside the cave, where the scene effect belongs.
    const hotspotStart = scene.indexOf('className="farm-v2-formation"');
    const hotspot = scene.slice(
      hotspotStart,
      scene.indexOf("</button>", hotspotStart),
    );
    expect(hotspot).not.toContain("<img");
    // The equipped formation is painted at the cave entrance in the main scene
    // and again inside the cave, both through the shared artwork module.
    expect(scene).toContain('className="farm-v2-formation-gate"');
    expect(scene).toContain('className="farm-v2-cave-formation"');
    expect(scene).toContain('formationArt(props.state.activeFormation)');
    expect(scene).not.toContain("taixu-xinghe-formation.webp");
  });

  it("only shows the cave formation effect while a formation is equipped", () => {
    const effect = scene.slice(scene.indexOf("farm-v2-cave-formation-aura") - 400);
    expect(effect).toContain("props.state.activeFormation && !formationExpired");
  });

  it("labels the hotspot using the equipped formation rather than a hard-coded tier", () => {
    expect(scene).toContain('FORMATION_NAMES[props.state.activeFormation]');
    expect(scene).not.toContain('aria-label={`太虛星河大陣，');
  });
});
