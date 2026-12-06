// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FarmCoinShortfallNotice, farmWalletShortfallScope } from "./FarmCoinShortfallNotice";
afterEach(cleanup);

it.each([
  ["core", "回存中央", "out", 100, 30],
  ["farm", "轉入福田", "in", 30, 100],
] as const)("offers only the matching direction for a confirmed %s shortfall", async (scope, label, dir, coins, centralCoins) => {
  const onConvert = vi.fn();
  render(<FarmCoinShortfallNotice scope={scope} details={{ cost:50, available:30 }}
    read={async () => ({ coins, centralCoins, localCoinsEnabled:true })} busy={false} onConvert={onConvert} />);
  expect(screen.queryByRole("button")).toBeNull();
  const button = await screen.findByRole("button",{name:new RegExp(label)});
  expect(screen.getByRole("status").textContent).toContain("還差 20 金幣");
  expect(onConvert).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(onConvert).toHaveBeenCalledExactlyOnceWith(dir);
});

it.each([ [30, true], [100, false] ] as const)("requires a covering opposite balance and an enabled ledger", async (source, localCoinsEnabled) => {
  const read = vi.fn(async () => ({ coins:source, centralCoins:30, localCoinsEnabled }));
  render(<FarmCoinShortfallNotice scope="core" details={{cost:70}} read={read} busy={false} onConvert={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("還差 40 金幣"));
  expect(screen.queryByRole("button")).toBeNull();
});

it("does not interpret an unspecified cost or ambiguous asset error as a conversion offer", () => {
  const read = vi.fn();
  render(<FarmCoinShortfallNotice scope="farm" details={undefined} read={read} busy={false} onConvert={vi.fn()} />);
  expect(screen.getByRole("status").textContent).toContain("福田金幣不足");
  expect(screen.queryByRole("button")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(farmWalletShortfallScope("INSUFFICIENT_FUNDS")).toBeNull();
  expect(farmWalletShortfallScope("CORE_COIN_LAND_INSUFFICIENT_FUNDS")).toBe("core");
});
