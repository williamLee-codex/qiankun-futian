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

  it("re-reads after a transaction changes the refresh key", async () => {
    const read = vi.fn(async () => ({ coins: 88 }));
    const { rerender } = render(<FarmCoinBalanceHud read={read} refreshKey={0} />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    read.mockResolvedValueOnce({ coins: 0 });
    rerender(<FarmCoinBalanceHud read={read} refreshKey={1} />);
    await waitFor(() => expect(document.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("0"));
  });

  it("shows nothing until the wallet answers, and never a broken number", async () => {
    const read = vi.fn(async () => ({ coins: Number.NaN }));
    const { container } = render(<FarmCoinBalanceHud read={read} />);
    expect(container.querySelector(".farm-v2-coin-hud")).toBeNull();
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(container.querySelector(".farm-v2-coin-hud")).toBeNull();
  });

  it("uses the farm coin image", async () => {
    render(<FarmCoinBalanceHud read={async () => ({ coins: 88 })} />);
    await waitFor(() => expect(document.querySelector(".farm-v2-coin-hud img")?.getAttribute("src")).toContain("images/farm/items/reward-coins.webp"));
  });
});
