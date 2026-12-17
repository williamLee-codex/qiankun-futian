// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isAndroidFarmClient, useAndroidFarmBack } from "./farmAndroidBack";

describe("Farm Android Back", () => {
  it("keeps desktop/iOS and home history untouched", () => {
    expect(isAndroidFarmClient("Mozilla/5.0 Android 15 Mobile")).toBe(true);
    expect(isAndroidFarmClient("Mozilla/5.0 iPhone")).toBe(false);
    const len = history.length;
    const close = vi.fn();
    const desktop = renderHook(() => useAndroidFarmBack(false, [{name:"bonus",open:true,close}]));
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(close).not.toHaveBeenCalled();
    desktop.unmount();
    renderHook(() => useAndroidFarmBack(true, [{name:"bonus",open:false,close}]));
    expect(history.length).toBe(len);
  });

  it("uses real traversal to dismiss only the top layer and preserves web state", async () => {
    history.replaceState({original:42}, "");
    const panel = vi.fn(), bonus = vi.fn();
    const {rerender,unmount} = renderHook(({showPanel,showBonus}) => useAndroidFarmBack(true, [
      {name:"panel",open:showPanel,close:panel},
      {name:"bonus",open:showBonus,close:bonus},
    ]), {initialProps:{showPanel:true,showBonus:true}});
    const len = history.length;
    act(() => history.back());
    await waitFor(() => expect(bonus).toHaveBeenCalledTimes(1));
    expect(panel).not.toHaveBeenCalled();
    rerender({showPanel:true,showBonus:false});
    expect(history.length).toBe(len);
    act(() => history.back());
    await waitFor(() => expect(panel).toHaveBeenCalledTimes(1));
    rerender({showPanel:false,showBonus:false});
    expect(history.state).toEqual({original:42});
    unmount();
  });

  it("keeps guard during a busy transaction and removes it on explicit close", async () => {
    history.replaceState({original:41}, "");
    const close = vi.fn(() => false as const);
    const {rerender} = renderHook(({open}) => useAndroidFarmBack(true, [{name:"busy",open,close}]), {initialProps:{open:true}});
    act(() => history.back());
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(history.state).toMatchObject({__qiankunFarmAndroidBackV2:true});
    rerender({open:false});
    await waitFor(() => expect(history.state).toEqual({original:41}));
    expect(close).toHaveBeenCalledTimes(1);
  });
});
