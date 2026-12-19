// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TiangongSceneBackdrop } from "./TiangongSceneBackdrop";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function viewport(desktop: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width: 768px") ? desktop : !desktop,
    media: query, addEventListener() {}, removeEventListener() {},
  }));
}

it.each([[true, "desktop", "TG-02-D_tiangong-terrace-desktop.webp"], [false, "mobile", "TG-02-M_tiangong-terrace-mobile.webp"]] as const)(
  "picks the %s painting from the viewport alone", (desktop, layout, file) => {
    viewport(desktop);
    const { container } = render(<TiangongSceneBackdrop scene="TG-02" />);
    const scene = container.querySelector(".tiangong-scene");
    expect(scene?.getAttribute("data-layout")).toBe(layout);
    const art = container.querySelector<HTMLImageElement>(".tiangong-scene__art");
    expect(art?.getAttribute("src")).toBe(`/images/farm/tiangong/${file}`);
    expect([art?.getAttribute("width"), art?.getAttribute("height")])
      .toEqual(desktop ? ["1344", "756"] : ["756", "1344"]);
    expect(art?.getAttribute("alt")).toBe("");
    expect(art?.getAttribute("aria-hidden")).toBe("true");
  });

it("keeps the functional surface over the painting without adding a second scroll owner", () => {
  viewport(false);
  render(<TiangongSceneBackdrop scene="TG-08"><p>寶箱內容</p></TiangongSceneBackdrop>);
  const surface = document.querySelector(".tiangong-scene__surface");
  expect(surface?.textContent).toBe("寶箱內容");
  expect(screen.getByText("寶箱內容")).toBeTruthy();
});

it("falls back to the desktop painting when the viewport cannot be measured", () => {
  vi.stubGlobal("matchMedia", undefined);
  const { container } = render(<TiangongSceneBackdrop scene="TG-10" />);
  expect(container.querySelector(".tiangong-scene")?.getAttribute("data-layout")).toBe("desktop");
});
