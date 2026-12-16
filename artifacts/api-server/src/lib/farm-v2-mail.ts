export type InboxAttachment = {
  id: string; assetKey: string; quantity: number;
  name: string; iconPath: string; claimedAt: string | null;
};

export type InboxMessage = {
  id: string; type: string; subject: string;
  createdAt: string; readAt: string | null;
  attachments: readonly InboxAttachment[];
};

export type InboxPage = { pendingCount: number; items: readonly InboxMessage[]; nextCursor: string | null };

export type InboxActionResult = {
  status: string; pendingCount: number; claimed: number; failed: number;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const views = new Set(["all", "unread", "unclaimed", "summary"]);

export function isInboxId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function isInboxView(value: unknown): value is "all" | "unread" | "unclaimed" | "summary" {
  return typeof value === "string" && views.has(value);
}

function attachment(value: unknown): InboxAttachment {
  if (!value || typeof value !== "object") throw new Error("INBOX_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (!isInboxId(row.id)) throw new Error("INBOX_RESPONSE_INVALID");
  if (typeof row.assetKey !== "string" || row.assetKey.length === 0) throw new Error("INBOX_RESPONSE_INVALID");
  if (typeof row.quantity !== "number" || !Number.isSafeInteger(row.quantity) || row.quantity < 1)
    throw new Error("INBOX_RESPONSE_INVALID");
  if (typeof row.name !== "string" || typeof row.iconPath !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  if (row.claimedAt !== null && typeof row.claimedAt !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  return { id: row.id, assetKey: row.assetKey, quantity: row.quantity, name: row.name, iconPath: row.iconPath, claimedAt: row.claimedAt };
}

function message(value: unknown): InboxMessage {
  if (!value || typeof value !== "object") throw new Error("INBOX_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (!isInboxId(row.id)) throw new Error("INBOX_RESPONSE_INVALID");
  if (typeof row.type !== "string" || typeof row.subject !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  if (typeof row.createdAt !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  if (row.readAt !== null && typeof row.readAt !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  if (!Array.isArray(row.attachments)) throw new Error("INBOX_RESPONSE_INVALID");
  return {
    id: row.id, type: row.type, subject: row.subject, createdAt: row.createdAt,
    readAt: row.readAt, attachments: row.attachments.map(attachment),
  };
}

/** The platform inbox returns a cursor page; anything else is a failure, not an empty mailbox. */
export function parseInboxPage(value: unknown): InboxPage {
  if (!value || typeof value !== "object") throw new Error("INBOX_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (row.status === "inbox_unavailable") throw new Error("INBOX_UNAVAILABLE");
  if (typeof row.pendingCount !== "number" || !Number.isSafeInteger(row.pendingCount))
    throw new Error("INBOX_RESPONSE_INVALID");
  if (!Array.isArray(row.items)) throw new Error("INBOX_RESPONSE_INVALID");
  const nextCursor = row.nextCursor;
  if (nextCursor !== undefined && nextCursor !== null && typeof nextCursor !== "string")
    throw new Error("INBOX_RESPONSE_INVALID");
  return { pendingCount: row.pendingCount, items: row.items.map(message), nextCursor: nextCursor ?? null };
}

export function parseInboxAction(value: unknown): InboxActionResult {
  if (!value || typeof value !== "object") throw new Error("INBOX_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (typeof row.status !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  const num = (input: unknown) => (typeof input === "number" && Number.isSafeInteger(input) ? input : 0);
  return { status: row.status, pendingCount: num(row.pendingCount), claimed: num(row.claimed), failed: num(row.failed) };
}

export type InboxItem = InboxMessage & { body: string };

/** Single-message fetch, used when the player opens a letter. */
export function parseInboxItem(value: unknown): InboxItem {
  if (!value || typeof value !== "object") throw new Error("INBOX_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (row.status === "inbox_unavailable") throw new Error("INBOX_UNAVAILABLE");
  const item = row.item;
  if (!item || typeof item !== "object") throw new Error("INBOX_RESPONSE_INVALID");
  const body = (item as Record<string, unknown>).body;
  if (typeof body !== "string") throw new Error("INBOX_RESPONSE_INVALID");
  return { ...message(item), body };
}

/** Attachments the player can still take. */
export function openAttachmentCount(item: InboxMessage): number {
  return item.attachments.filter(entry => entry.claimedAt === null).length;
}
