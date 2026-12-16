// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FarmMailPanel } from "./FarmMailPanel";
import type { FarmMailAction, FarmMailItem, FarmMailMessage, FarmMailPage, FarmMailTransport } from "./farmMailTransport";

const messageId = "44444444-4444-4444-8444-444444444444";
const attachmentId = "55555555-5555-4555-8555-555555555555";

const message = (overrides: Partial<FarmMailMessage> = {}): FarmMailMessage => ({
  id: messageId, type: "cycle_reward", subject: "混沌種子",
  createdAt: "2026-12-15T00:00:00Z", readAt: null,
  attachments: [{
    id: attachmentId, assetKey: "farm_v2.chaos_seed", quantity: 3,
    name: "混沌種子", iconPath: "/farm-v2/images/farm/items/seeds/seed-6.png", claimedAt: null,
  }],
  ...overrides,
});

const item = (overrides: Partial<FarmMailItem> = {}): FarmMailItem => ({ ...message(), body: "本週配送三顆。", ...overrides });

function transport(overrides: Partial<FarmMailTransport> = {}) {
  const list = vi.fn().mockResolvedValue({ pendingCount: 1, items: [message()], nextCursor: null } as FarmMailPage);
  const get = vi.fn().mockResolvedValue(item());
  const read = vi.fn().mockResolvedValue(undefined);
  const claim = vi.fn().mockResolvedValue({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 } as FarmMailAction);
  return { full: { list, get, read, claim, ...overrides }, list, get, read, claim };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("站內信", () => {
  it("lists letters, opens one and returns to the list", async () => {
    const { full, get, read } = transport();
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    expect(await screen.findByText("本週配送三顆。")).toBeTruthy();
    expect(get).toHaveBeenCalledWith(messageId);
    expect(read).toHaveBeenCalledWith(messageId);
    fireEvent.click(screen.getByRole("button", { name: "返回信件列表" }));
    expect(await screen.findByRole("list", { name: "信件列表" })).toBeTruthy();
  });

  it("closes back to the screen the player came from", async () => {
    const onClose = vi.fn();
    render(<FarmMailPanel transport={transport().full} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "關閉站內信" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("claims an attachment, refreshes the warehouse and re-reads the inbox", async () => {
    const { full, claim, list, get } = transport();
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(<FarmMailPanel transport={full} onClose={vi.fn()} onWarehouseChanged={refresh} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    await screen.findByText("本週配送三顆。");
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("附件已入庫。")).toBeTruthy();
    expect(claim).toHaveBeenCalledWith(messageId);
    expect(refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("says a repeated claim did not credit twice", async () => {
    const { full } = transport({
      claim: vi.fn().mockResolvedValue({ status: "claim_not_required", pendingCount: 0, claimed: 0, failed: 0 }),
    });
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    await screen.findByText("本週配送三顆。");
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("附件已領取，庫存未重複入帳。")).toBeTruthy();
  });

  it("reports a partial claim", async () => {
    const { full } = transport({
      claim: vi.fn().mockResolvedValue({ status: "partial_failure", pendingCount: 1, claimed: 1, failed: 1 }),
    });
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    await screen.findByText("本週配送三顆。");
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("部分附件未入庫，請稍後再試。")).toBeTruthy();
  });

  it("keeps the letter unclaimed when the claim is refused", async () => {
    const { full, list } = transport({ claim: vi.fn().mockRejectedValue(new Error("FARM_MAIL_CLAIM_REFUSED")) });
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    await screen.findByText("本週配送三顆。");
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("附件尚未入庫，請稍後再試。")).toBeTruthy();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "領取附件" })).toBeTruthy();
  });

  it("shows a claimed letter without a claim button", async () => {
    const claimed = message({ readAt: "2026-12-15T01:00:00Z", attachments: [{ ...message().attachments[0]!, claimedAt: "2026-12-15T01:00:00Z" }] });
    const { full } = transport({
      list: vi.fn().mockResolvedValue({ pendingCount: 0, items: [claimed], nextCursor: null }),
      get: vi.fn().mockResolvedValue({ ...claimed, body: "本週配送三顆。" }),
    });
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    expect(await screen.findByText("附件已領取。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "領取附件" })).toBeNull();
  });

  it("says so when there is no mail", async () => {
    render(<FarmMailPanel transport={transport({ list: vi.fn().mockResolvedValue({ pendingCount: 0, items: [], nextCursor: null }) }).full} onClose={vi.fn()} />);
    expect(await screen.findByText("目前沒有信件。")).toBeTruthy();
  });

  it("works the same on a phone viewport", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const { full } = transport();
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    expect(await screen.findByText("本週配送三顆。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "返回信件列表" }));
    expect(await screen.findByRole("list", { name: "信件列表" })).toBeTruthy();
  });
});
