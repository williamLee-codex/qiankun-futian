import { describe, expect, it } from "vitest";
import { openAttachmentCount, parseInboxAction, parseInboxItem, parseInboxPage } from "./farm-v2-mail";

const messageId = "44444444-4444-4444-8444-444444444444";
const attachmentId = "55555555-5555-4555-8555-555555555555";

const message = (overrides: Record<string, unknown> = {}) => ({
  id: messageId, type: "cycle_reward", subject: "混沌種子", createdAt: "2026-12-15T00:00:00Z",
  readAt: null,
  attachments: [{
    id: attachmentId, assetKey: "farm_v2.chaos_seed", quantity: 3,
    name: "混沌種子", iconPath: "/farm-v2/images/farm/items/seeds/seed-6.png", claimedAt: null,
  }],
  ...overrides,
});

describe("inbox page", () => {
  it("reads the authoritative feed and counts open attachments", () => {
    const page = parseInboxPage({
      pendingCount: 2,
      items: [message(), message({ id: "66666666-6666-4666-8666-666666666666", readAt: "2026-12-15T01:00:00Z", attachments: [] })],
      nextCursor: null,
    });
    expect(page.items).toHaveLength(2);
    expect(page.pendingCount).toBe(2);
    expect(openAttachmentCount(page.items[0]!)).toBe(1);
    expect(openAttachmentCount(page.items[1]!)).toBe(0);
  });

  it("reports an unavailable inbox instead of an empty mailbox", () => {
    expect(() => parseInboxPage({ status: "inbox_unavailable" })).toThrow("INBOX_UNAVAILABLE");
  });

  it("rejects a feed it cannot trust", () => {
    expect(() => parseInboxPage({ items: [] })).toThrow("INBOX_RESPONSE_INVALID");
    expect(() => parseInboxPage({ pendingCount: 0, items: [{ ...message(), id: "nope" }] }))
      .toThrow("INBOX_RESPONSE_INVALID");
    expect(() => parseInboxPage({ pendingCount: 0, items: [message({ attachments: [{ id: attachmentId }] })] }))
      .toThrow("INBOX_RESPONSE_INVALID");
  });

  it("reads a single message with its body", () => {
    const item = parseInboxItem({ item: { ...message(), body: "本週配送三顆。" } });
    expect(item.body).toBe("本週配送三顆。");
    expect(item.subject).toBe("混沌種子");
    expect(() => parseInboxItem({ item: message() })).toThrow("INBOX_RESPONSE_INVALID");
  });
});

describe("inbox action", () => {
  it("keeps the claim counts", () => {
    expect(parseInboxAction({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 }))
      .toEqual({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 });
    expect(parseInboxAction({ status: "partial_failure", claimed: 1, failed: 1 }))
      .toEqual({ status: "partial_failure", pendingCount: 0, claimed: 1, failed: 1 });
  });

  it("rejects an action without a status", () => {
    expect(() => parseInboxAction({ claimed: 1 })).toThrow("INBOX_RESPONSE_INVALID");
    expect(() => parseInboxAction(null)).toThrow("INBOX_RESPONSE_INVALID");
  });
});
