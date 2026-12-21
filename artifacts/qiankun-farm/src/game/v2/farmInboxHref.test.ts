import { describe, expect, it } from "vitest";
import { buildInboxHref, safeViewQuery } from "./farmInboxHref";

const origin = "https://www.yuceluopan.com";

describe("Farm 站內信入口", () => {
  it("carries the current page when the Farm owns the window", () => {
    expect(buildInboxHref({ pathname: "/farm", search: "?tab=盆栽" })).toBe("/inbox?from=%2Ffarm%3Ftab%3D%25E7%259B%2586%25E6%25A0%25BD");
  });

  it("uses the host entry, not the iframe URL, when embedded", () => {
    expect(buildInboxHref({ pathname: "/apps/qiankun-futian/farm", embedded: true })).toBe("/inbox?from=%2Ffutian");
  });

  it("prefers a same-origin referring host page when embedded", () => {
    expect(buildInboxHref({ pathname: "/farm", embedded: true, referrer: origin + "/futian?tab=land", origin }))
      .toBe("/inbox?from=%2Ffutian%3Ftab%3Dland");
    expect(buildInboxHref({ pathname: "/farm", embedded: true, referrer: "https://evil.example/x", origin }))
      .toBe("/inbox?from=%2Ffutian");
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
it("keeps benign view labels distinct through both K/V serializations",()=>{
  const tab = "田地 & 總覽", scene = "晨景 #1";
  const search = "?" + new URLSearchParams({tab,scene,token:"must-drop",other:"ignored"}).toString();
  const href = buildInboxHref({pathname:"/farm",embedded:true,referrer:origin+"/futian"+search,origin});
  const from = new URL(href,origin).searchParams.get("from");
  const target = new URL(from!,origin);
  expect(target.pathname).toBe("/futian");
  expect([...target.searchParams]).toEqual([["tab",tab],["scene",scene]]);
  expect(target.hash).toBe("");
});
