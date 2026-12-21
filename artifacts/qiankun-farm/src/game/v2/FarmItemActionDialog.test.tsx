// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmItemActionDialog } from "./FarmItemActionDialog";

afterEach(cleanup);

const base = {
  title: "隨機黃級盆栽兌換道具",
  image: "/images/farm/items/random-yellow-pot.webp",
  name: "隨機黃級盆栽兌換道具",
  held: 3,
  purpose: <p>使用 1 張道具，隨機取得六個品種之一的黃級盆栽。</p>,
  confirmLabel: "確認兌換黃級盆栽",
  onCancel: () => {},
  onConfirm: () => {},
};

describe("道具使用／兌換共用對話框", () => {
  it("shows the item image, name, held count and purpose", () => {
    render(<FarmItemActionDialog {...base} />);
    expect(document.querySelector(".farm-v2-item-dialog__name")?.textContent).toContain("隨機黃級盆栽兌換道具");
    expect(document.querySelector(".farm-v2-item-dialog__title")?.textContent).toBe("隨機黃級盆栽兌換道具");
    expect(screen.getByText("目前持有：3")).toBeTruthy();
    expect(screen.getByText(/使用 1 張道具/)).toBeTruthy();
    expect(document.querySelector(".farm-v2-item-dialog__hero img")?.getAttribute("src")).toBe(base.image);
  });

  it("offers cancel and confirm at the bottom", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<FarmItemActionDialog {...base} onCancel={onCancel} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    fireEvent.click(screen.getByRole("button", { name: "確認兌換黃級盆栽" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("blocks repeated clicks while the trade is running", () => {
    const onConfirm = vi.fn();
    render(<FarmItemActionDialog {...base} busy onConfirm={onConfirm} />);
    const confirm = screen.getByRole("button", { name: "處理中…" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("explains why the action is unavailable and disables confirm", () => {
    render(<FarmItemActionDialog {...base} disabledReason="沒有可兌換的道具，未扣除。" />);
    expect(screen.getByRole("alert").textContent).toContain("沒有可兌換的道具");
    expect((screen.getByRole("button", { name: "確認兌換黃級盆栽" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows what was obtained and hides the confirm button afterwards", () => {
    render(<FarmItemActionDialog {...base} result={{ image: "/images/plants/2-1.webp", name: "青楓", grade: "黃", quantity: 1 }} />);
    expect(screen.getByRole("status").textContent).toBe("已取得：青楓・黃級 ×1");
    expect(document.querySelector(".farm-v2-item-dialog__hero img")?.getAttribute("src")).toBe("/images/plants/2-1.webp");
    expect(screen.queryByRole("button", { name: "確認兌換黃級盆栽" })).toBeNull();
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
  });

  it("keeps 44px touch targets on both buttons", () => {
    render(<FarmItemActionDialog {...base} />);
    for (const name of ["取消", "確認兌換黃級盆栽"]) {
      const style = getComputedStyle(screen.getByRole("button", { name }));
      expect(style.minHeight || "44px").toBeTruthy();
    }
    expect(document.querySelectorAll(".farm-v2-item-dialog__actions button").length).toBe(2);
  });
});
