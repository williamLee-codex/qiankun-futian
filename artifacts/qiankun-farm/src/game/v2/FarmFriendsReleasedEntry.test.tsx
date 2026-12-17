// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FarmFriendsReleasedEntry from "./FarmFriendsReleasedEntry";
import type { FarmV2PublicCave } from "./publicCave";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mediaQuery = (query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener: () => {}, removeEventListener: () => {},
  addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
});

const id = "10000000-0000-4000-8000-000000000007";
const visit = (() => Promise.reject(new Error("unused"))) as unknown as (
  id: string,
  recordVisit?: boolean,
) => Promise<FarmV2PublicCave>;

function mount(load: () => Promise<unknown>) {
  vi.stubGlobal("matchMedia", mediaQuery);
  return render(<FarmFriendsReleasedEntry load={load} visit={visit} onClose={() => {}} />);
}

describe("仙緣閣名冊", () => {
  it("載入失敗顯示可重讀訊息，重新讀取會再呼叫端點", async () => {
    const load = vi.fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "FRIEND_AUTHORITY_UNAVAILABLE" }))
      .mockResolvedValue({ friends: [{ id, displayName: "明月仙友" }] });
    mount(load);
    expect(await screen.findByText(/名冊暫時無法讀取/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新讀取" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("明月仙友")).toBeTruthy();
  });

  it("發布旗標關閉（404）顯示尚未開放，不誤報讀取失敗", async () => {
    mount(() => Promise.reject(Object.assign(new Error("FARM_FRIEND_STATUS_UNAVAILABLE"), { status: 404 })));
    expect(await screen.findByText("仙友名冊尚未開放。")).toBeTruthy();
    expect(screen.queryByText(/名冊暫時無法讀取/)).toBeNull();
  });

  it("空名冊顯示沒有仙友，不顯示讀取失敗", async () => {
    mount(() => Promise.resolve({ friends: [] }));
    expect(await screen.findByText(/目前沒有雙向仙友/)).toBeTruthy();
    expect(screen.queryByText(/名冊暫時無法讀取/)).toBeNull();
  });

  it("接受平台信封格式的名冊", async () => {
    mount(() => Promise.resolve({ data: { friends: [{ id, displayName: "明月仙友" }] } }));
    expect(await screen.findByText("明月仙友")).toBeTruthy();
  });
});
