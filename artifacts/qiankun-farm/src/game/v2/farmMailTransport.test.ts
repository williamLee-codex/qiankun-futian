import { describe, expect, it, vi } from "vitest";
import { mailTransport } from "./farmMailTransport";

const letterId = "44444444-4444-4444-8444-444444444444";
const otherId = "55555555-5555-4555-8555-555555555555";
const row = {
  id: letterId, kind: "chaos", title: "混沌種子", body: "本週配送",
  attachments: [{ item: "chaos-seed", quantity: 3 }],
  read: false, claimed: false, createdAt: "2026-12-15T00:00:00.000Z",
};

describe("mail transport", () => {
  it("lists letters and validates each row", async () => {
    const request = vi.fn().mockResolvedValue({ letters: [row] });
    expect(await mailTransport(request).list()).toEqual([row]);
    expect(request).toHaveBeenCalledWith("farm/v2/mail", "GET");

    const broken = vi.fn().mockResolvedValue({ letters: [{ ...row, id: "nope" }] });
    await expect(mailTransport(broken).list()).rejects.toThrow("FARM_MAIL_RESPONSE_INVALID");
  });

  it("marks a letter read", async () => {
    const request = vi.fn().mockResolvedValue({ status: "read" });
    await mailTransport(request).read(letterId);
    expect(request).toHaveBeenCalledWith(`farm/v2/mail/${letterId}/read`, "POST", {});
    await expect(mailTransport(request).read("nope")).rejects.toThrow("FARM_MAIL_LETTER_INVALID");
  });

  it("claims with a fresh request id and keeps the receipt", async () => {
    const request = vi.fn().mockResolvedValue({
      status: "claimed", receipt: { letterId, items: [{ item: "chaos-seed", quantity: 3 }] },
    });
    const claim = await mailTransport(request, () => "22222222-2222-4222-8222-222222222222").claim(letterId);
    expect(claim).toEqual({ status: "claimed", items: [{ item: "chaos-seed", quantity: 3 }] });
    expect(request).toHaveBeenCalledWith(`farm/v2/mail/${letterId}/claim`, "POST",
      { requestId: "22222222-2222-4222-8222-222222222222" });
  });

  it("rejects a receipt for another letter or a refused claim", async () => {
    const wrong = vi.fn().mockResolvedValue({ status: "claimed", receipt: { letterId: otherId, items: [] } });
    await expect(mailTransport(wrong).claim(letterId)).rejects.toThrow("FARM_MAIL_RESPONSE_INVALID");

    const refused = vi.fn().mockResolvedValue({ status: "warehouse_unavailable" });
    await expect(mailTransport(refused).claim(letterId)).rejects.toThrow("FARM_MAIL_CLAIM_REFUSED");
  });
});
