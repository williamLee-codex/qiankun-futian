import { describe, expect, it, vi } from "vitest";
import { mailTransport } from "./farmMailTransport";

const messageId = "44444444-4444-4444-8444-444444444444";
const attachmentId = "55555555-5555-4555-8555-555555555555";

const message = {
  id: messageId, type: "cycle_reward", subject: "混沌種子",
  createdAt: "2026-12-15T00:00:00Z", readAt: null,
  attachments: [{
    id: attachmentId, assetKey: "farm_v2.chaos_seed", quantity: 3,
    name: "混沌種子", iconPath: "/farm-v2/images/farm/items/seeds/seed-6.png", claimedAt: null,
  }],
};

describe("mail transport", () => {
  it("lists the inbox view and validates every row", async () => {
    const request = vi.fn().mockResolvedValue({ pendingCount: 1, items: [message], nextCursor: null });
    const page = await mailTransport(request).list("unclaimed");
    expect(page.items).toHaveLength(1);
    expect(request).toHaveBeenCalledWith("farm/v2/mail?view=unclaimed", "GET");

    const broken = vi.fn().mockResolvedValue({ pendingCount: 0, items: [{ ...message, id: "nope" }] });
    await expect(mailTransport(broken).list()).rejects.toThrow("FARM_MAIL_RESPONSE_INVALID");
  });

  it("fetches one message with its body", async () => {
    const request = vi.fn().mockResolvedValue({ item: { ...message, body: "本週配送三顆。" } });
    const item = await mailTransport(request).get(messageId);
    expect(item.body).toBe("本週配送三顆。");
    expect(request).toHaveBeenCalledWith(`farm/v2/mail?id=${messageId}`, "GET");
    await expect(mailTransport(request).get("nope")).rejects.toThrow("FARM_MAIL_MESSAGE_INVALID");
  });

  it("marks a message read", async () => {
    const request = vi.fn().mockResolvedValue({ status: "read", pendingCount: 0, claimed: 0, failed: 0 });
    await mailTransport(request).read(messageId);
    expect(request).toHaveBeenCalledWith(`farm/v2/mail/${messageId}/read`, "POST", {});
  });

  it("claims once and keeps the inbox counts", async () => {
    const request = vi.fn().mockResolvedValue({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 });
    expect(await mailTransport(request).claim(messageId))
      .toEqual({ status: "claimed", pendingCount: 0, claimed: 1, failed: 0 });
    expect(request).toHaveBeenCalledWith(`farm/v2/mail/${messageId}/claim`, "POST", {});
  });

  it("does not treat a refused claim as success", async () => {
    const refused = vi.fn().mockResolvedValue({ status: "attachment_unclaimed" });
    await expect(mailTransport(refused).claim(messageId)).rejects.toThrow("FARM_MAIL_CLAIM_REFUSED");
    const failed = vi.fn().mockResolvedValue({ status: "partial_failure", pendingCount: 1, claimed: 0, failed: 1 });
    expect((await mailTransport(failed).claim(messageId)).status).toBe("partial_failure");
  });
});
