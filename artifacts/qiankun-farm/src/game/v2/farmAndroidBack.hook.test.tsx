// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useAndroidBack, type BackLayer } from "./farmAndroidBack";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const press = () => window.dispatchEvent(new Event("popstate"));

it("keeps one sentinel in front of the farm and closes the top layer per press", () => {
  const pushed = vi.spyOn(window.history, "pushState");
  const closed: string[] = [];
  const open = new Set(["panel", "bonus"]);
  const layers: BackLayer[] = [
    { name: "panel", close: () => { open.delete("panel"); closed.push("panel"); } },
    { name: "bonus", close: () => { open.delete("bonus"); closed.push("bonus"); } },
  ];
  renderHook(() => useAndroidBack({ enabled: true, layers, isOpen: name => open.has(name) }));
  expect(pushed).toHaveBeenCalledTimes(1);

  press();
  expect(closed).toEqual(["bonus"]);
  expect(pushed).toHaveBeenCalledTimes(2);

  press();
  expect(closed).toEqual(["bonus", "panel"]);
  expect(pushed).toHaveBeenCalledTimes(3);
});

it("falls through to the host when no layer is open", () => {
  const pushed = vi.spyOn(window.history, "pushState");
  const close = vi.fn();
  renderHook(() => useAndroidBack({ enabled: true, layers: [{ name: "panel", close }], isOpen: () => false }));
  press();
  expect(close).not.toHaveBeenCalled();
  expect(pushed).toHaveBeenCalledTimes(1);
});

it("reads the newest layers without re-subscribing", () => {
  const pushed = vi.spyOn(window.history, "pushState");
  const first = vi.fn(), second = vi.fn();
  const { rerender } = renderHook(
    ({ layers }: { layers: BackLayer[] }) => useAndroidBack({ enabled: true, layers, isOpen: () => true }),
    { initialProps: { layers: [{ name: "panel", close: first }] } },
  );
  rerender({ layers: [{ name: "panel", close: second }] });
  press();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
  expect(pushed).toHaveBeenCalledTimes(2);
});

it("does nothing while disabled and stops listening after unmount", () => {
  const pushed = vi.spyOn(window.history, "pushState");
  const close = vi.fn();
  const disabled = renderHook(() => useAndroidBack({ enabled: false, layers: [{ name: "panel", close }], isOpen: () => true }));
  expect(pushed).not.toHaveBeenCalled();
  press();
  expect(close).not.toHaveBeenCalled();
  disabled.unmount();

  const live = renderHook(() => useAndroidBack({ enabled: true, layers: [{ name: "panel", close }], isOpen: () => true }));
  live.unmount();
  press();
  expect(close).not.toHaveBeenCalled();
});
