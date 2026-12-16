export type FarmMailAttachment = {
  id: string; assetKey: string; quantity: number;
  name: string; iconPath: string; claimedAt: string | null;
};

export type FarmMailMessage = {
  id: string; type: string; subject: string;
  createdAt: string; readAt: string | null;
  attachments: readonly FarmMailAttachment[];
};

export type FarmMailPage = {
  pendingCount: number;
  items: readonly FarmMailMessage[];
  nextCursor: string | null;
};

export type FarmMailAction = {
  status: string; pendingCount: number; claimed: number; failed: number;
};

export type FarmMailView = "all" | "unread" | "unclaimed";

export type FarmMailItem = FarmMailMessage & { body: string };

export type FarmMailTransport = {
  list(view?: FarmMailView): Promise<FarmMailPage>;
  get(messageId: string): Promise<FarmMailItem>;
  read(messageId: string): Promise<void>;
  claim(messageId: string): Promise<FarmMailAction>;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function attachment(value: unknown): FarmMailAttachment {
  if (!value || typeof value !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !uuid.test(row.id)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.assetKey !== "string" || row.assetKey.length === 0) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.quantity !== "number" || !Number.isSafeInteger(row.quantity) || row.quantity < 1)
    throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.name !== "string" || typeof row.iconPath !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (row.claimedAt !== null && typeof row.claimedAt !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  return {
    id: row.id, assetKey: row.assetKey, quantity: row.quantity,
    name: row.name, iconPath: row.iconPath, claimedAt: row.claimedAt,
  };
}

function message(value: unknown): FarmMailMessage {
  if (!value || typeof value !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !uuid.test(row.id)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.type !== "string" || typeof row.subject !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.createdAt !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (row.readAt !== null && typeof row.readAt !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (!Array.isArray(row.attachments)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  return {
    id: row.id, type: row.type, subject: row.subject, createdAt: row.createdAt,
    readAt: row.readAt, attachments: row.attachments.map(attachment),
  };
}

type Request = (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>;

export function mailTransport(request: Request): FarmMailTransport {
  return {
    async list(view = "all") {
      const body = await request(`farm/v2/mail?view=${view}`, "GET");
      if (!body || typeof body !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const row = body as Record<string, unknown>;
      if (typeof row.pendingCount !== "number" || !Number.isSafeInteger(row.pendingCount))
        throw new Error("FARM_MAIL_RESPONSE_INVALID");
      if (!Array.isArray(row.items)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const nextCursor = row.nextCursor;
      if (nextCursor !== undefined && nextCursor !== null && typeof nextCursor !== "string")
        throw new Error("FARM_MAIL_RESPONSE_INVALID");
      return { pendingCount: row.pendingCount, items: row.items.map(message), nextCursor: nextCursor ?? null };
    },
    async get(messageId) {
      if (!uuid.test(messageId)) throw new Error("FARM_MAIL_MESSAGE_INVALID");
      const body = await request(`farm/v2/mail?id=${messageId}`, "GET");
      if (!body || typeof body !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const item = (body as Record<string, unknown>).item;
      if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>).body !== "string") {
        throw new Error("FARM_MAIL_RESPONSE_INVALID");
      }
      return { ...message(item), body: String((item as Record<string, unknown>).body) };
    },
    async read(messageId) {
      if (!uuid.test(messageId)) throw new Error("FARM_MAIL_MESSAGE_INVALID");
      const body = await request(`farm/v2/mail/${messageId}/read`, "POST", {});
      if (!body || typeof body !== "object" || (body as { status?: unknown }).status !== "read") {
        throw new Error("FARM_MAIL_RESPONSE_INVALID");
      }
    },
    async claim(messageId) {
      if (!uuid.test(messageId)) throw new Error("FARM_MAIL_MESSAGE_INVALID");
      const body = await request(`farm/v2/mail/${messageId}/claim`, "POST", {});
      if (!body || typeof body !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const row = body as Record<string, unknown>;
      if (typeof row.status !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const num = (input: unknown) => (typeof input === "number" && Number.isSafeInteger(input) ? input : 0);
      // A claim the inbox did not confirm must not look like a success on screen.
      if (!["claimed", "claim_not_required", "partial_failure"].includes(row.status)) {
        throw new Error("FARM_MAIL_CLAIM_REFUSED");
      }
      return { status: row.status, pendingCount: num(row.pendingCount), claimed: num(row.claimed), failed: num(row.failed) };
    },
  };
}
