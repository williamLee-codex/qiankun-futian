import { describe, expect, it } from "vitest";
import { buildInboxHref, safeViewQuery } from "./farmInboxHref";

const origin = "https://www.yuceluopan.com";

describe("Farm 站內信入口", () => {
  it("carries the current page when the Farm owns the window", () => {
    expect(buildInboxHref({ pathname: "/farm", search: "?tab=盆栽" })).toBe("/inbox?from=%2Ffarm%3Ftab%3D%E7%9B%86%E6%A0%BD");
  });

  it("uses the host entry, not the iframe URL, when embedded", () => {
    expect(buildInboxHref({ pathname: "/apps/qiankun-futian/farm", embedded: true })).toBe("/inbox?from=%2Fapps%2Fqiankun-futian");
  });

  it("prefers a same-origin referring host page when embedded", () => {
    expect(buildInboxHref({ pathname: "/farm", embedded: true, referrer: origin + "/apps/qiankun-futian?tab=land", origin }))
      .toBe("/inbox?from=%2Fapps%2Fqiankun-futian%3Ftab%3Dland");
    expect(buildInboxHref({ pathname: "/farm", embedded: true, referrer: "https://evil.example/x", origin }))
      .toBe("/inbox?from=%2Fapps%2Fqiankun-futian");
  });

  it("drops tokens, codes, session values and the fragment", () => {
    expect(safeViewQuery("?tab=land&token=abc&access_token=x&code=1&session=2&sig=3&jwt=4")).toBe("?tab=land");
    expect(buildInboxHref({ pathname: "/farm", search: "?token=abc#access_token=1" })).toBe("/inbox?from=%2Ffarm");
  });

  it("refuses unsafe or self-referential paths", () => {
    for (const pathname of ["//evil.example/x", "/a\\b", "x", "/inbox", "/inbox/", "/INBOX", "/inbox//"]) {
      expect(buildInboxHref({ pathname })).toBe("/inbox");
    }
  });
});
