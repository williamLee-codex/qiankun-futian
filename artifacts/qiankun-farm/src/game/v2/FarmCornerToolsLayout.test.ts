import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
const view = readFileSync(new URL("./FarmV2AuthenticatedView.tsx", import.meta.url), "utf8");
const tools = view.slice(view.indexOf('<div className="farm-v2-corner-tools"'), view.indexOf("</FarmHudLayer>"));
const rules = css.slice(css.indexOf("/* All six original images contain baked captions"));

describe("six corner tool captions", () => {
  it("retains the original six buttons, images, and one accessible caption each", () => {
    expect(tools.match(/<button\b/g)).toHaveLength(6);
    for (const asset of ["coin-conversion-icon.webp", "qiankun-bag.webp", "30-day-signin-icon.png", "newcomer-6x-icon.png", "first-recharge-icon.png", "reward-tasks-icon.webp"]) {
      expect(tools.match(new RegExp(asset.replace(".", "\\."), "g"))).toHaveLength(1);
    }
    expect(tools.match(/className="farm-tool-caption(?: farm-task-launcher-caption)?"/g)).toHaveLength(6);
    expect(tools).toContain("farm-recurring-dot");
  });
  it("shares a single bottom caption geometry, typography and fixed two-by-three grid", () => {
    expect(rules).toContain("grid-template-columns:repeat(3,minmax(0,1fr))");
    expect(rules).toContain("grid-template-rows:repeat(2,minmax(0,1fr))");
    expect(rules).toContain("inset-block-end:1px");
    expect(rules).toContain("height:var(--farm-tool-label-height)");
    expect(rules).toContain("font-size:clamp(9px,.75vw,11px)");
    expect(rules).not.toContain("farm-task-launcher-caption");
    expect(rules).not.toContain("--farm-tool-label-top");
    expect(rules).toContain("clip-path:inset(0 0 calc((1 - var(--farm-tool-art-cut)) * 100%) 0)");
  });
});
