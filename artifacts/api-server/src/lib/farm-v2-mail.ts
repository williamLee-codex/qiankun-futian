export type MailAttachment = { item: string; quantity: number };

export type MailLetter = {
  id: string; kind: "system" | "chaos" | "rank" | "event";
  title: string; body: string;
  attachments: readonly MailAttachment[];
  read: boolean; claimed: boolean; createdAt: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = new Set(["system", "chaos", "rank", "event"]);

export function isMailId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

function attachment(value: unknown): MailAttachment {
  if (!value || typeof value !== "object") throw new Error("MAIL_RESPONSE_INVALID");
  const { item, quantity } = value as Record<string, unknown>;
  if (typeof item !== "string" || item.length === 0 || item.length > 64) throw new Error("MAIL_RESPONSE_INVALID");
  const qty = quantity ?? 1;
  if (typeof qty !== "number" || !Number.isSafeInteger(qty) || qty < 1 || qty > 999) throw new Error("MAIL_RESPONSE_INVALID");
  return { item, quantity: qty };
}

export function parseMailLetters(value: unknown): MailLetter[] {
  if (!Array.isArray(value)) throw new Error("MAIL_RESPONSE_INVALID");
  return value.map(entry => {
    if (!entry || typeof entry !== "object") throw new Error("MAIL_RESPONSE_INVALID");
    const letter = entry as Record<string, unknown>;
    if (!isMailId(letter.id)) throw new Error("MAIL_RESPONSE_INVALID");
    if (typeof letter.kind !== "string" || !kinds.has(letter.kind)) throw new Error("MAIL_RESPONSE_INVALID");
    if (typeof letter.title !== "string" || letter.title.length === 0) throw new Error("MAIL_RESPONSE_INVALID");
    if (typeof letter.body !== "string") throw new Error("MAIL_RESPONSE_INVALID");
    if (!Array.isArray(letter.attachments)) throw new Error("MAIL_RESPONSE_INVALID");
    if (typeof letter.read !== "boolean" || typeof letter.claimed !== "boolean") throw new Error("MAIL_RESPONSE_INVALID");
    if (typeof letter.createdAt !== "string") throw new Error("MAIL_RESPONSE_INVALID");
    return {
      id: letter.id, kind: letter.kind as MailLetter["kind"],
      title: letter.title, body: letter.body,
      attachments: letter.attachments.map(attachment),
      read: letter.read, claimed: letter.claimed, createdAt: letter.createdAt,
    };
  });
}

export type MailClaimOutcome =
  | { status: "claimed" | "already_claimed"; receipt: { letterId: string; items: readonly MailAttachment[] } }
  | { status: "missing" | "warehouse_unavailable" | "grant_failed" };

export function parseMailClaim(value: unknown): MailClaimOutcome {
  if (!value || typeof value !== "object") throw new Error("MAIL_RESPONSE_INVALID");
  const outcome = value as Record<string, unknown>;
  const status = outcome.status;
  if (status === "missing" || status === "warehouse_unavailable" || status === "grant_failed") return { status };
  if (status !== "claimed" && status !== "already_claimed") throw new Error("MAIL_RESPONSE_INVALID");
  const receipt = outcome.receipt;
  if (!receipt || typeof receipt !== "object") throw new Error("MAIL_RESPONSE_INVALID");
  const { letterId, items } = receipt as Record<string, unknown>;
  if (!isMailId(letterId) || !Array.isArray(items)) throw new Error("MAIL_RESPONSE_INVALID");
  return { status, receipt: { letterId, items: items.map(attachment) } };
}

/** Unread count for the mailbox badge. */
export function unreadCount(letters: readonly MailLetter[]): number {
  return letters.filter(letter => !letter.read).length;
}

/** Letters still holding an unclaimed attachment. */
export function claimableCount(letters: readonly MailLetter[]): number {
  return letters.filter(letter => !letter.claimed && letter.attachments.length > 0).length;
}
