// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmTeamCreatePanel } from "./FarmTeamCreatePanel";

afterEach(cleanup);

describe("建隊表單", () => {
  it("cannot submit an empty name", () => {
    const onSubmit = vi.fn();
    render(<FarmTeamCreatePanel onSubmit={onSubmit} />);
    const button = screen.getByRole("button", { name: /建立隊伍/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("請輸入隊名");
  });

  it("sends the name exactly as typed with the chosen badge", () => {
    const onSubmit = vi.fn();
    render(<FarmTeamCreatePanel onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("隊名"), { target: { value: "天工小隊" } });
    fireEvent.change(screen.getByLabelText("徽章"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: /建立隊伍/ }));
    expect(onSubmit).toHaveBeenCalledWith({ name: "天工小隊", badge: 7 });
  });

  it("stays disabled while a creation is in flight", () => {
    render(<FarmTeamCreatePanel busy onSubmit={() => {}} message="" />);
    expect((screen.getByRole("button", { name: "建立中…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the server verdict without inventing one", () => {
    render(<FarmTeamCreatePanel onSubmit={() => {}} message="隊名尚未通過審核。" />);
    expect(screen.getByRole("status").textContent).toContain("隊名尚未通過審核");
  });

  it("keeps 44px touch targets", () => {
    render(<FarmTeamCreatePanel onSubmit={() => {}} />);
    const button = screen.getByRole("button", { name: /建立隊伍/ }) as HTMLButtonElement;
    expect([button.style.minHeight, button.style.minWidth]).toEqual(["44px", "44px"]);
    expect((screen.getByLabelText("隊名") as HTMLInputElement).style.minHeight).toBe("44px");
  });
});
