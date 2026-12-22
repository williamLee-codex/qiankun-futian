// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { FarmCoinBalanceHud } from "./FarmCoinBalanceHud";

afterEach(cleanup);

describe("左上角福田金幣餘額", () => {
  it("reads the authoritative wallet balance", async () => {
    const read = vi.fn(async () => ({ coins: 12345 }));
    render(<FarmCoinBalanceHud read={read} />);
    await waitFor(() => expect(document.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("12,345"));
    expect(read).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".farm-v2-coin-hud")?.getAttribute("aria-label")).toBe("福田金幣餘額 12345");
  });

  it("does not refetch when an equal-valued array is passed again", async () => {
    const read = vi.fn(async () => ({ coins: 55 }));
    const { rerender } = render(<FarmCoinBalanceHud read={read} refreshKey={[1, 2]} />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    rerender(<FarmCoinBalanceHud read={read} refreshKey={[1, 2]} />);
    rerender(<FarmCoinBalanceHud read={read} refreshKey={[1, 2]} />);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("re-reads after a transaction changes the refresh key", async () => {
    const read = vi.fn(async () => ({ coins: 88 }));
    const { rerender } = render(<FarmCoinBalanceHud read={read} refreshKey={0} />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    read.mockResolvedValueOnce({ coins: 0 });
    rerender(<FarmCoinBalanceHud read={read} refreshKey={1} />);
    await waitFor(() => expect(document.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("0"));
  });

  it("shows a dash, never a fake zero, until the wallet answers", async () => {
    const read = vi.fn(() => new Promise<{ coins: number }>(() => {}));
    const { container } = render(<FarmCoinBalanceHud read={read} />);
    expect(container.querySelector(".farm-v2-coin-hud")).not.toBeNull();
    expect(container.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("—");
    expect(container.textContent).toContain("福田金幣：—");
    expect(container.querySelector(".farm-v2-coin-hud")?.getAttribute("aria-label")).toBe("福田金幣餘額讀取中");
  });

  it("keeps the dash when the wallet cannot be read", async () => {
    const read = vi.fn(async () => ({ coins: Number.NaN }));
    const { container } = render(<FarmCoinBalanceHud read={read} />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(container.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("—");
  });

  it("uses the farm coin image", async () => {
    render(<FarmCoinBalanceHud read={async () => ({ coins: 88 })} />);
    await waitFor(() => expect(document.querySelector(".farm-v2-coin-hud img")?.getAttribute("src")).toContain("images/farm/items/reward-coins.webp"));
  });
});
