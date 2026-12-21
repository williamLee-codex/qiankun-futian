// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmTerraceAutoHunt } from "./FarmTerraceAutoHunt";

afterEach(cleanup);
const ready = { state: "ready" as const, entitled: true, enabled: false, runsToday: 2 };

describe("自動開荒開關", () => {
  it("shows the authority's entitlement, switch and runs today", () => {
    render(<FarmTerraceAutoHunt view={ready} onToggle={() => {}} />);
    expect(screen.getByText("已具備")).toBeTruthy();
    expect(screen.getByText("未啟用")).toBeTruthy();
    expect(screen.getByText("2 次")).toBeTruthy();
  });

  it("asks to enable, then to disable", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<FarmTerraceAutoHunt view={ready} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: "啟用自動開荒" }));
    expect(onToggle).toHaveBeenCalledWith(true);
    rerender(<FarmTerraceAutoHunt view={{ ...ready, enabled: true }} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: "停用自動開荒" }));
    expect(onToggle).toHaveBeenLastCalledWith(false);
  });

  it("refuses to enable without the entitlement", () => {
    render(<FarmTerraceAutoHunt view={{ ...ready, entitled: false }} onToggle={() => {}} />);
    expect((screen.getByRole("button", { name: "啟用自動開荒" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("still allows turning it off after the entitlement lapses", () => {
    const onToggle = vi.fn();
    render(<FarmTerraceAutoHunt view={{ ...ready, entitled: false, enabled: true }} onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "停用自動開荒" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it("refuses to enable while the service is not open or a call is in flight", () => {
    const { rerender } = render(<FarmTerraceAutoHunt view={{ ...ready, state: "unavailable" }} onToggle={() => {}} />);
    expect((screen.getByRole("button", { name: "啟用自動開荒" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("尚未開放");
    rerender(<FarmTerraceAutoHunt view={ready} busy onToggle={() => {}} />);
    expect((screen.getByRole("button", { name: "處理中…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the shown state and reports the error when a call fails", () => {
    render(<FarmTerraceAutoHunt view={{ ...ready, message: "未能確認啟用結果，請重試。" }} onToggle={() => {}} />);
    expect(screen.getByText("未啟用")).toBeTruthy();
    expect(screen.getByText("2 次")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("未能確認啟用結果");
  });

  it("keeps a 44px touch target", () => {
    render(<FarmTerraceAutoHunt view={ready} onToggle={() => {}} />);
    const button = screen.getByRole("button", { name: "啟用自動開荒" }) as HTMLButtonElement;
    expect([button.style.minHeight, button.style.minWidth]).toEqual(["44px", "44px"]);
  });
});
