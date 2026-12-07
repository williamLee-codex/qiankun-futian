// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FarmCoinWallet } from "./FarmCoinWallet";
import { FARM_COIN_ART_PATH } from "./FarmCoinWalletArtLayout";
import { getFarmWalletArtwork } from "./farmWalletArtwork";
const testImages: HTMLImageElement[] = [];
afterEach(() => { cleanup(); for (const image of testImages.splice(0)) image.removeAttribute("src"); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const balances = { coins: 100, centralCoins: 200, localCoinsEnabled: true };
it("does not enable a transfer before the wallet read is confirmed", () => {
  const read = vi.fn(() => new Promise<typeof balances>(() => {}));
  const transfer = vi.fn(async () => balances);
  render(<FarmCoinWallet read={read} transfer={transfer} pending={() => []} busy={false} />);
  expect(screen.getByRole("button", { name: "確認轉換" }).hasAttribute("disabled")).toBe(true);
  expect(transfer).not.toHaveBeenCalled();
});
it("keeps transfers disabled if the backend says the farm ledger is off", async () => {
  const read = vi.fn(async () => ({ ...balances, localCoinsEnabled: false }));
  const transfer = vi.fn(async () => balances);
  render(<FarmCoinWallet read={read} transfer={transfer} pending={() => []} busy={false} />);
  await waitFor(() => expect(screen.getByText(/福田金幣帳本尚未啟用/)).toBeTruthy());
  expect(screen.getByRole("button", { name: "確認轉換" }).hasAttribute("disabled")).toBe(true);
  expect(transfer).not.toHaveBeenCalled();
});
it("enables transfer only after confirmed enabled balances", async () => {
  const read = vi.fn(async () => balances);
  const transfer = vi.fn(async () => balances);
  render(<FarmCoinWallet read={read} transfer={transfer} pending={() => []} busy={false} />);
  const choose = screen.getByRole("button", { name: /向下箭頭/ });
  await waitFor(() => expect(choose).toHaveProperty("disabled", false));
  fireEvent.click(choose);
  fireEvent.change(screen.getByRole("textbox", { name: "轉帳金額" }), { target: { value: "10" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "轉入福田" }).hasAttribute("disabled")).toBe(false));
});
it("does not reuse a prior reader's verified balances while the replacement reader is pending", async () => {
  const transfer=vi.fn(async()=>balances);
  const view=render(<FarmCoinWallet read={async()=>balances} transfer={transfer} pending={()=>[]} busy={false}/>);
  const choose = screen.getByRole("button", { name: /向下箭頭/ });
  await waitFor(() => expect(choose).toHaveProperty("disabled", false));
  fireEvent.click(choose);
  fireEvent.change(screen.getByRole("textbox",{name:"轉帳金額"}),{target:{value:"10"}});
  expect((screen.getByRole("button",{name:"轉入福田"}) as HTMLButtonElement).disabled).toBe(false);
  view.rerender(<FarmCoinWallet read={()=>new Promise(()=>{})} transfer={transfer} pending={()=>[]} busy={false}/>);
  expect((screen.getByRole("button",{name:"轉入福田"}) as HTMLButtonElement).disabled).toBe(true);
  expect(transfer).not.toHaveBeenCalled();
});

// The approved art path only mounts once the art image loads; jsdom never
// decodes images, so resolve the load synchronously.
function stubArt(onRequest: (finish: (loaded: boolean) => void) => void) {
  vi.stubGlobal("Image", function MockImage() {
    const image = document.createElement("img");
    testImages.push(image);
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    let complete = false;
    let width = 0;
    Object.defineProperties(image, {
      complete: { get: () => complete },
      naturalWidth: { get: () => width },
      src: {
        get: () => src.get!.call(image),
        set: (url: string) => {
          src.set!.call(image, url);
          complete = false;
          width = 0;
          onRequest((loaded) => {
            complete = true;
            width = loaded ? 1536 : 0;
            image.dispatchEvent(new Event(loaded ? "load" : "error"));
          });
        },
      },
    });
    return image;
  });
}
function loadArt() { stubArt((finish) => queueMicrotask(() => finish(true))); }
async function artWallet(overrides: Partial<typeof balances> = {}) {
  loadArt();
  const value = { ...balances, ...overrides };
  const transfer = vi.fn(async () => value);
  render(<FarmCoinWallet read={async () => value} transfer={transfer} pending={() => []} busy={false} onClose={() => {}} />);
  const choice = await screen.findByRole("button", { name: "中央金幣轉入福田" });
  await waitFor(() => expect(choice).toHaveProperty("disabled", false));
  return { transfer };
}
const amountInput = () => screen.getByRole("textbox", { name: "轉換金額" }) as HTMLInputElement;
it("adds quick amounts cumulatively and never submits", async () => {
  const { transfer } = await artWallet({ centralCoins: 5000, coins: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "中央金幣轉入福田" }));
  for (const name of ["增加 1000 金幣", "增加 100 金幣", "增加 10 金幣", "增加 1 金幣"]) fireEvent.click(screen.getByRole("button", { name }));
  expect(amountInput().value).toBe("1111");
  expect(transfer).not.toHaveBeenCalled();
});
it("caps quick amounts at the source balance", async () => {
  await artWallet({ centralCoins: 150 });
  fireEvent.click(screen.getByRole("button", { name: "中央金幣轉入福田" }));
  fireEvent.click(screen.getByRole("button", { name: "增加 1000 金幣" }));
  expect(amountInput().value).toBe("150");
  fireEvent.click(screen.getByRole("button", { name: "增加 100 金幣" }));
  expect(amountInput().value).toBe("150");
  expect((screen.getByRole("button", { name: "確認轉換" }) as HTMLButtonElement).disabled).toBe(false);
});
it("clears the amount when the transfer direction changes", async () => {
  await artWallet();
  fireEvent.click(screen.getByRole("button", { name: "中央金幣轉入福田" }));
  fireEvent.click(screen.getByRole("button", { name: "增加 100 金幣" }));
  expect(amountInput().value).toBe("100");
  fireEvent.click(screen.getByRole("button", { name: "福田金幣回存中央" }));
  expect(amountInput().value).toBe("");
  expect((screen.getByRole("button", { name: "確認轉換" }) as HTMLButtonElement).disabled).toBe(true);
});
it("keeps the approved art on screen while the balances are still loading", async () => {
  loadArt();
  render(<FarmCoinWallet read={() => new Promise(() => {})} transfer={vi.fn(async () => balances)} pending={() => []} busy={false} onClose={() => {}} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "增加 1 金幣" })).toBeTruthy());
  expect(screen.getAllByText("讀取中…").length).toBeGreaterThan(0);
  expect((screen.getByRole("button", { name: "確認轉換" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "最大可轉換金額" }) as HTMLButtonElement).disabled).toBe(true);
});

it("leaves both approved-art directions unselected and the amount locked on manual open", async () => {
  const { transfer } = await artWallet();
  expect(screen.getByRole("button", { name: "中央金幣轉入福田" }).getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("button", { name: "福田金幣回存中央" }).getAttribute("aria-pressed")).toBe("false");
  expect(amountInput().value).toBe("");
  expect(amountInput().disabled).toBe(true);
  expect(screen.getByRole("button", { name: "增加 10 金幣" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "最大可轉換金額" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "確認轉換" })).toHaveProperty("disabled", true);
  expect(transfer).not.toHaveBeenCalled();
});

it.each([
  ["in", "中央金幣轉入福田"],
  ["out", "福田金幣回存中央"],
] as const)("keeps amount blank until the player confirms a suggested %s transfer", async (direction, selection) => {
  loadArt();
  const transfer = vi.fn(async () => balances);
  render(<FarmCoinWallet initialDirection={direction} read={async () => balances} transfer={transfer} pending={() => []} busy={false} onClose={() => {}} />);
  const choice = await screen.findByRole("button", { name: selection });
  await waitFor(() => expect(choice).toHaveProperty("disabled", false));
  expect(choice.getAttribute("aria-pressed")).toBe("true");
  expect(amountInput().value).toBe("");
  expect(screen.getByRole("button", { name: "確認轉換" })).toHaveProperty("disabled", true);
  fireEvent.change(amountInput(), { target: { value: "10" } });
  expect(transfer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "確認轉換" }));
  await waitFor(() => expect(transfer).toHaveBeenCalledExactlyOnceWith(direction, 10));
});

it("does not request approved wallet artwork for the standalone recovery form", async () => {
  const requestArt = vi.fn();
  vi.stubGlobal("Image", class { set src(value: string) { requestArt(value); } });
  render(<FarmCoinWallet read={async () => balances} transfer={vi.fn()} pending={() => []} busy={false} />);
  await waitFor(() => expect(screen.getByRole("button", { name: /向下箭頭/ })).toHaveProperty("disabled", false));
  expect(requestArt).not.toHaveBeenCalled();
});

it("keeps a slow opening closable, then exposes the existing form on image error", async () => {
  let fail = () => {};
  stubArt((finish) => { fail = () => finish(false); });
  const close = vi.fn(), transfer = vi.fn();
  render(<FarmCoinWallet read={async () => balances} transfer={transfer} pending={() => []} busy={false} onClose={close} />);
  expect(screen.getByRole("status").textContent).toContain("正在載入金幣轉換介面");
  fireEvent.click(screen.getByRole("button", { name: "關閉金幣轉換" }));
  expect(close).toHaveBeenCalledOnce();
  fail();
  const choose = await screen.findByRole("button", { name: /向下箭頭/ });
  await waitFor(() => expect(choose).toHaveProperty("disabled", false));
  expect(screen.getByRole("button", { name: "確認轉換" })).toHaveProperty("disabled", true);
  expect(transfer).not.toHaveBeenCalled();
});

it("mounts the exact preloaded image on every wallet open without a new request", async () => {
  const request = vi.fn((finish: (loaded: boolean) => void) => finish(true));
  stubArt(request);
  const src = `${import.meta.env.BASE_URL ?? "/"}${FARM_COIN_ART_PATH}`;
  const warmed = getFarmWalletArtwork(src, "low");
  warmed.src = src;
  const props = { read: async () => balances, transfer: vi.fn(), pending: () => [], busy: false, onClose: () => {} };
  const first = render(<FarmCoinWallet {...props} />);
  await waitFor(() => expect(first.container.querySelector("img")).toBe(warmed));
  first.unmount();
  const second = render(<FarmCoinWallet {...props} />);
  await waitFor(() => expect(second.container.querySelector("img")).toBe(warmed));
  expect(request).toHaveBeenCalledOnce();
  expect(props.transfer).not.toHaveBeenCalled();
});
