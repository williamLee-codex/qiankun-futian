// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FarmRandomYellowPotVoucherDialog } from "./FarmRandomYellowPotVoucherDialog";

afterEach(cleanup);

describe("兌換券對話框", () => {
  it("redeems once, shows the obtained pot and refreshes the count", async () => {
    const onRefresh = vi.fn(async () => {});
    const onRedeem = vi.fn(async () => ({ status: "redeemed", reward: { species: 1, grade: "黃" } })) as never;
    render(<FarmRandomYellowPotVoucherDialog grade="黃" onClose={() => {}} onRedeem={onRedeem} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole("button", { name: "確認兌換黃級盆栽" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已取得"));
    expect(onRedeem).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "確認兌換黃級盆栽" })).toBeNull();
  });

  it("explains a missing voucher without charging", async () => {
    const onRedeem = vi.fn(async () => ({ status: "missing_item" })) as never;
    render(<FarmRandomYellowPotVoucherDialog grade="黃" onClose={() => {}} onRedeem={onRedeem} onRefresh={async () => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "確認兌換黃級盆栽" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("沒有可兌換的道具"));
    expect((screen.getByRole("button", { name: "確認兌換黃級盆栽" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
