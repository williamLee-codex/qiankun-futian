// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { FarmCoinBalanceHud } from "./FarmCoinBalanceHud";

afterEach(cleanup);

describe("左上角福田金幣餘額", () => {
  it("shows the authoritative balance", () => {
    render(<FarmCoinBalanceHud balance={12345} />);
    expect(document.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("12,345");
    expect(document.querySelector(".farm-v2-coin-hud")?.getAttribute("aria-label")).toBe("福田金幣餘額 12345");
  });

  it("never renders a negative or broken balance", () => {
    const { rerender } = render(<FarmCoinBalanceHud balance={-5} />);
    expect(document.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("0");
    rerender(<FarmCoinBalanceHud balance={Number.NaN} />);
    expect(document.querySelector(".farm-v2-coin-hud__value")?.textContent).toBe("0");
  });

  it("uses the farm coin image", () => {
    render(<FarmCoinBalanceHud balance={88} />);
    expect(document.querySelector(".farm-v2-coin-hud img")?.getAttribute("src")).toContain("images/farm/items/reward-coins.webp");
  });
});
