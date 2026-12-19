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

it("shows live seats and refuses to fake a join when the deployment has no join authority", async () => {
  desktopViewport();
  mount();
  fireEvent.click(screen.getByRole("tab", { name: "建隊加入" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "建隊加入" })).toBeTruthy());
  expect(screen.getByText(/額度屬於席位/)).toBeTruthy();
  expect(screen.getByText(/目前席位 \d+／50/)).toBeTruthy();
  expect(screen.getByText(/我的今日額度：印記 \d+/)).toBeTruthy();
  expect(screen.getByText("隊長")).toBeTruthy();
  expect(screen.getByText("副隊長")).toBeTruthy();
  expect(screen.getByText("監工")).toBeTruthy();
  const button = screen.getByRole("button", { name: "加入本週隊伍" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(screen.getByText(/尚未開啟入隊通道/)).toBeTruthy();
});

it("joins through the server transaction and reads the seats again", async () => {
  desktopViewport();
  const base = createTerracePreviewTransport({ power: 106, seed: 77 });
  const join = vi.fn(async () => ({ status: "ok", seat: 7, notice: "" }));
  const read = vi.fn(() => base.read());
  render(<FarmTerrace664 transport={{ ...base, join, read }} assetBase="/" preview />);
  fireEvent.click(screen.getByRole("tab", { name: "建隊加入" }));
  const button = await screen.findByRole("button", { name: "加入本週隊伍" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  const readsBefore = read.mock.calls.length;
  fireEvent.click(button);
  await waitFor(() => expect(join).toHaveBeenCalledTimes(1));
  const input = (join.mock.calls[0] as unknown as [{ requestId: string; scope?: { teamId: string } }])[0];
  expect(input.requestId.length).toBeGreaterThan(10);
  expect(input.scope === undefined || typeof input.scope.teamId === "string").toBe(true);
  await waitFor(() => expect(screen.getByText("已入隊，席位與額度立即生效。")).toBeTruthy());
  expect(read.mock.calls.length).toBeGreaterThan(readsBefore);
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
