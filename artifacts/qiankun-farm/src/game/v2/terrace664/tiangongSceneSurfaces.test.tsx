// @vitest-environment jsdom
import { createRef } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SCENE_TABS, FarmTerrace664 } from "./FarmTerrace664";
import { createTerracePreviewTransport } from "./terrace664Preview";
import { tiangongScenes } from "../tiangongScenes";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function desktopViewport() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width: 768px"),
    media: query, addEventListener() {}, removeEventListener() {},
  }));
}

function mount(extra: { sceneBackRef?: { current: (() => boolean) | null } } = {}) {
  const transport = createTerracePreviewTransport({ power: 106, seed: 77 });
  render(<FarmTerrace664 transport={transport} assetBase="/" preview {...extra} />);
}

it("mounts every one of the thirteen scenes exactly once across the terrace", () => {
  const hub = ["TG-08", "TG-10", "TG-11"];
  const exterior = ["TG-01"];
  const mounted = [...SCENE_TABS.map(tab => tab.scene), ...hub, ...exterior];
  expect(mounted).toHaveLength(13);
  expect(new Set(mounted).size).toBe(13);
  expect(mounted.slice().sort()).toEqual(tiangongScenes.map(scene => scene.code).sort());
  // No module screen may fall back to the 梯田 painting.
  expect(SCENE_TABS.filter(tab => tab.scene === "TG-02")).toHaveLength(1);
});

it.each(SCENE_TABS.map(tab => [tab.label, tab.scene] as const))(
  "paints %s with its own approved desktop background", async (label, scene) => {
    desktopViewport();
    mount();
    fireEvent.click(screen.getByRole("tab", { name: label }));
    const surface = await waitFor(() => {
      const node = document.querySelector(`.terrace664__scene[data-scene="${scene}"]`);
      expect(node).toBeTruthy();
      return node as HTMLElement;
    });
    const art = surface.querySelector<HTMLImageElement>(".tiangong-scene__art");
    expect(art?.getAttribute("src")).toContain(`/images/farm/tiangong/${scene}-D_`);
    expect(art?.getAttribute("width")).toBe("1344");
    expect(document.querySelector(".terrace664")?.getAttribute("data-scene")).toBe(scene);
  });

it("paints the phone line on a phone viewport", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width: 768px") ? false : true,
    media: query, addEventListener() {}, removeEventListener() {},
  }));
  mount();
  fireEvent.click(screen.getByRole("tab", { name: "勳章" }));
  const surface = await waitFor(() => {
    const node = document.querySelector('.terrace664__scene[data-scene="TG-12"]');
    expect(node).toBeTruthy();
    return node as HTMLElement;
  });
  const art = surface.querySelector<HTMLImageElement>(".tiangong-scene__art");
  expect(art?.getAttribute("src")).toContain("TG-12-M_");
  expect(art?.getAttribute("height")).toBe("1344");
});

it("returns from a module screen to the map and lets Android back do the same", async () => {
  desktopViewport();
  const sceneBackRef = createRef<(() => boolean) | null>() as { current: (() => boolean) | null };
  mount({ sceneBackRef });
  await waitFor(() => expect(screen.getByText(/1 \/ 12 層/)).toBeTruthy());
  expect(sceneBackRef.current?.()).toBe(false);

  fireEvent.click(screen.getByRole("tab", { name: "規則" }));
  expect(document.querySelector(".terrace664")?.getAttribute("data-scene-tab")).toBe("rules");
  expect(screen.getByRole("button", { name: "返回地圖" })).toBeTruthy();

  expect(sceneBackRef.current?.()).toBe(true);
  await waitFor(() => expect(document.querySelector(".terrace664")?.getAttribute("data-scene-tab")).toBe("map"));
  expect(screen.queryByRole("button", { name: "返回地圖" })).toBeNull();
});

it("states the approved team rules without offering a join request", async () => {
  desktopViewport();
  mount();
  fireEvent.click(screen.getByRole("tab", { name: "建隊加入" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "建隊加入" })).toBeTruthy());
  expect(screen.getByText(/額度屬於席位/)).toBeTruthy();
  expect(screen.getByText(/滿編每日 160 次、每週 1120 次/)).toBeTruthy();
  expect(screen.getByText("隊長")).toBeTruthy();
  expect(screen.getByText("副隊長")).toBeTruthy();
  expect(screen.getByText("監工")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /加入|申請/ })).toBeNull();
});

it("collects the approved rules on one read-only page", async () => {
  desktopViewport();
  mount();
  fireEvent.click(screen.getByRole("tab", { name: "規則" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "規則說明" })).toBeTruthy());
  expect(screen.getByText(/共 12 層、664 格/)).toBeTruthy();
  expect(screen.getByText(/印記每日 3 次/)).toBeTruthy();
  expect(screen.getByText(/十二層全部清空後開放/)).toBeTruthy();
});
