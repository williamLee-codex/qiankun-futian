import { describe, expect, it } from "vitest";
import { buildInboxHref } from "./farmInboxHref";

describe("Farm 站內信入口", () => {
  it("carries the current Farm page so the return lands there", () => {
    expect(buildInboxHref({ pathname: "/farm", search: "?tab=盆栽" })).toBe("/inbox?from=%2Ffarm%3Ftab%3D%E7%9B%86%E6%A0%BD");
  });
  it("never attaches an unsafe path", () => {
    for (const bad of [{ pathname: "//evil.example/x" }, { pathname: "/a\\b" }, { pathname: "x" }, { pathname: "/inbox" }]) {
      expect(buildInboxHref(bad)).toBe("/inbox");
    }
  });
});
