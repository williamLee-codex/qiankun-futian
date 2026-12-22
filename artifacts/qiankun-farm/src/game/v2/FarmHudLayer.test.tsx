// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { FarmHudLayer } from "./FarmHudLayer";

afterEach(() => {
  cleanup();
  document.getElementById("farm-v2-hud-layer")?.remove();
});

describe("懸浮層", () => {
  it("mounts the floating controls outside a transformed scene container", () => {
    const { container, getByTestId } = render(
      <div data-testid="scene" style={{ transform: "scale(0.8)" }}>
        <FarmHudLayer>
          <div className="farm-v2-corner-tools" data-testid="tools" />
        </FarmHudLayer>
      </div>,
    );
    const host = document.getElementById("farm-v2-hud-layer");
    expect(host).not.toBeNull();
    expect(host?.parentElement).toBe(document.body);
    expect(container.querySelector(".farm-v2-corner-tools")).toBeNull();
    expect(host?.querySelector(".farm-v2-corner-tools")).not.toBeNull();
    expect(getByTestId("scene").contains(getByTestId("tools"))).toBe(false);
  });

  it("reuses one host and removes it when empty", () => {
    const first = render(<FarmHudLayer><span /></FarmHudLayer>);
    const second = render(<FarmHudLayer><span /></FarmHudLayer>);
    expect(document.querySelectorAll("#farm-v2-hud-layer").length).toBe(1);
    first.unmount();
    expect(document.getElementById("farm-v2-hud-layer")).not.toBeNull();
    second.unmount();
    expect(document.getElementById("farm-v2-hud-layer")).toBeNull();
  });
});
