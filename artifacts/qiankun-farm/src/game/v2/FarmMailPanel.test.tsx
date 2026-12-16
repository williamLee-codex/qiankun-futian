// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FarmMailPanel } from "./FarmMailPanel";
import type { FarmMailLetter, FarmMailTransport } from "./farmMailTransport";

const letterId = "44444444-4444-4444-8444-444444444444";

const letter = (overrides: Partial<FarmMailLetter> = {}): FarmMailLetter => ({
  id: letterId, kind: "chaos", title: "混沌種子", body: "本週配送三顆。",
  attachments: [{ item: "chaos-seed", quantity: 3 }],
  read: false, claimed: false, createdAt: "2026-12-15T00:00:00.000Z",
  ...overrides,
});

function transport(overrides: Partial<FarmMailTransport> = {}) {
  const list = vi.fn().mockResolvedValue([letter()]);
  const read = vi.fn().mockResolvedValue(undefined);
  const claim = vi.fn().mockResolvedValue({ status: "claimed", items: [{ item: "chaos-seed", quantity: 3 }] });
  const full: FarmMailTransport = { list, read, claim, ...overrides };
  return { full, list, read, claim };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("站內信", () => {
  it("lists letters, opens one and returns to the list", async () => {
    const { full, read } = transport();
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    const row = await screen.findByRole("button", { name: /混沌種子/ });
    fireEvent.click(row);
    expect(await screen.findByText("本週配送三顆。")).toBeTruthy();
    expect(read).toHaveBeenCalledWith(letterId);
    fireEvent.click(screen.getByRole("button", { name: "返回信件列表" }));
    expect(await screen.findByRole("list", { name: "信件列表" })).toBeTruthy();
  });

  it("closes back to the screen the player came from", async () => {
    const onClose = vi.fn();
    render(<FarmMailPanel transport={transport().full} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "關閉站內信" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("claims an attachment, refreshes the warehouse and marks the letter", async () => {
    const { full, claim } = transport();
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(<FarmMailPanel transport={full} onClose={vi.fn()} onWarehouseChanged={refresh} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("附件已入庫。")).toBeTruthy();
    expect(claim).toHaveBeenCalledWith(letterId);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("附件已領取。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "領取附件" })).toBeNull();
  });

  it("tells the player a repeated claim did not credit twice", async () => {
    const { full } = transport({
      claim: vi.fn().mockResolvedValue({ status: "already_claimed", items: [{ item: "chaos-seed", quantity: 3 }] }),
    });
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("附件已領取，庫存未重複入帳。")).toBeTruthy();
  });

  it("keeps the letter unclaimed when the warehouse refuses", async () => {
    const { full, list } = transport({ claim: vi.fn().mockRejectedValue(new Error("FARM_MAIL_CLAIM_REFUSED")) });
    render(<FarmMailPanel transport={full} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /混沌種子/ }));
    fireEvent.click(screen.getByRole("button", { name: "領取附件" }));
    expect(await screen.findByText("附件尚未入庫，請稍後再試。")).toBeTruthy();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "領取附件" })).toBeTruthy();
  });

  it("says so when there is no mail", async () => {
    render(<FarmMailPanel transport={transport({ list: vi.fn().mockResolvedValue([]) }).full} onClose={vi.fn()} />);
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
