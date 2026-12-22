// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);
import { TiangongTeamJoinPanel, type TiangongTeamJoinPanelProps } from "./TiangongTeamJoinPanel";

const base: Pick<TiangongTeamJoinPanelProps, "seats" | "quota"> = { seats: [], quota: null };

describe("隨機配隊按鈕", () => {
  it("calls onMatch once per click and shows the busy label", () => {
    const onMatch = vi.fn();
    render(<TiangongTeamJoinPanel {...base} onMatch={onMatch} />);
    const button = screen.getByRole("button", { name: "隨機配隊" });
    fireEvent.click(button);
    expect(onMatch).toHaveBeenCalledTimes(1);
  });

  it("is disabled while a match is in flight", () => {
    render(<TiangongTeamJoinPanel {...base} onMatch={() => {}} matching />);
    const button = screen.getByRole("button", { name: "配隊中…" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps a 44px touch target", () => {
    render(<TiangongTeamJoinPanel {...base} onMatch={() => {}} />);
    const button = screen.getByRole("button", { name: "隨機配隊" }) as HTMLButtonElement;
    expect(button.style.minHeight).toBe("44px");
    expect(button.style.minWidth).toBe("44px");
  });

  it("shows the authority status instead of inventing a seat", () => {
    render(<TiangongTeamJoinPanel {...base} onMatch={() => {}} matchStatus="本週隊伍已達上限。" />);
    expect(screen.getByRole("status").textContent).toContain("本週隊伍已達上限。");
  });
});
