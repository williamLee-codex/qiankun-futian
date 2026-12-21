import { describe, expect, it } from "vitest";
import { claimableCount, parseMailClaim, parseMailLetters, unreadCount } from "./farm-v2-mail";

const letterId = "44444444-4444-4444-8444-444444444444";

const letter = (overrides: Record<string, unknown> = {}) => ({
  id: letterId, kind: "chaos", title: "混沌種子", body: "本週配送",
  attachments: [{ item: "chaos-seed", quantity: 3 }],
  read: false, claimed: false, createdAt: "2026-12-15T00:00:00.000Z",
  ...overrides,
});

describe("mail letters", () => {
  it("reads a letter list and counts what still needs attention", () => {
    const letters = parseMailLetters([
      letter(),
      letter({ id: "55555555-5555-4555-8555-555555555555", read: true, claimed: true }),
      letter({ id: "66666666-6666-4666-8666-666666666666", attachments: [] }),
    ]);
    expect(letters).toHaveLength(3);
    expect(letters[0]!.attachments).toEqual([{ item: "chaos-seed", quantity: 3 }]);
    expect(unreadCount(letters)).toBe(2);
    expect(claimableCount(letters)).toBe(1);
  });

  it("defaults a missing attachment quantity to one", () => {
    expect(parseMailLetters([letter({ attachments: [{ item: "seed" }] })])[0]!.attachments)
      .toEqual([{ item: "seed", quantity: 1 }]);
  });

  it("rejects a list it cannot trust", () => {
    expect(() => parseMailLetters({})).toThrow("MAIL_RESPONSE_INVALID");
    expect(() => parseMailLetters([letter({ id: "nope" })])).toThrow("MAIL_RESPONSE_INVALID");
    expect(() => parseMailLetters([letter({ kind: "promo" })])).toThrow("MAIL_RESPONSE_INVALID");
    expect(() => parseMailLetters([letter({ attachments: [{ item: "seed", quantity: 0 }] })]))
      .toThrow("MAIL_RESPONSE_INVALID");
  });
});

describe("mail claim outcome", () => {
  it("accepts a stored receipt", () => {
    expect(parseMailClaim({ status: "already_claimed", receipt: { letterId, items: [{ item: "seed", quantity: 2 }] } }))
      .toEqual({ status: "already_claimed", receipt: { letterId, items: [{ item: "seed", quantity: 2 }] } });
  });

  it("passes through the refusals", () => {
    expect(parseMailClaim({ status: "missing" })).toEqual({ status: "missing" });
    expect(parseMailClaim({ status: "warehouse_unavailable" })).toEqual({ status: "warehouse_unavailable" });
    expect(parseMailClaim({ status: "grant_failed" })).toEqual({ status: "grant_failed" });
  });

  it("rejects an outcome without a usable receipt", () => {
    expect(() => parseMailClaim({ status: "claimed" })).toThrow("MAIL_RESPONSE_INVALID");
    expect(() => parseMailClaim({ status: "claimed", receipt: { letterId: "nope", items: [] } }))
      .toThrow("MAIL_RESPONSE_INVALID");
    expect(() => parseMailClaim({ status: "granted" })).toThrow("MAIL_RESPONSE_INVALID");
  });
});
