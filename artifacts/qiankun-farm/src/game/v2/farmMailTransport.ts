export type FarmMailAttachment = { item: string; quantity: number };

export type FarmMailLetter = {
  id: string;
  kind: "system" | "chaos" | "rank" | "event";
  title: string;
  body: string;
  attachments: readonly FarmMailAttachment[];
  read: boolean;
  claimed: boolean;
  createdAt: string;
};

export type FarmMailClaim = {
  status: "claimed" | "already_claimed";
  items: readonly FarmMailAttachment[];
};

export type FarmMailTransport = {
  list(): Promise<FarmMailLetter[]>;
  read(letterId: string): Promise<void>;
  claim(letterId: string): Promise<FarmMailClaim>;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = new Set(["system", "chaos", "rank", "event"]);

function attachment(value: unknown): FarmMailAttachment {
  if (!value || typeof value !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  const { item, quantity } = value as Record<string, unknown>;
  const qty = quantity ?? 1;
  if (typeof item !== "string" || item.length === 0 || typeof qty !== "number"
    || !Number.isSafeInteger(qty) || qty < 1) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  return { item, quantity: qty };
}

function letter(value: unknown): FarmMailLetter {
  if (!value || typeof value !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !uuid.test(row.id)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.kind !== "string" || !kinds.has(row.kind)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.title !== "string" || row.title.length === 0) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.body !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (!Array.isArray(row.attachments)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.read !== "boolean" || typeof row.claimed !== "boolean") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  if (typeof row.createdAt !== "string") throw new Error("FARM_MAIL_RESPONSE_INVALID");
  return {
    id: row.id, kind: row.kind as FarmMailLetter["kind"],
    title: row.title, body: row.body,
    attachments: row.attachments.map(attachment),
    read: row.read, claimed: row.claimed, createdAt: row.createdAt,
  };
}

type Request = (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>;

export function mailTransport(request: Request, newRequestId: () => string = () => crypto.randomUUID()): FarmMailTransport {
  return {
    async list() {
      const body = await request("farm/v2/mail", "GET");
      if (!body || typeof body !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const rows = (body as { letters?: unknown }).letters;
      if (!Array.isArray(rows)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
      return rows.map(letter);
    },
    async read(letterId) {
      if (!uuid.test(letterId)) throw new Error("FARM_MAIL_LETTER_INVALID");
      const body = await request(`farm/v2/mail/${letterId}/read`, "POST", {});
      if (!body || typeof body !== "object" || (body as { status?: unknown }).status !== "read") {
        throw new Error("FARM_MAIL_RESPONSE_INVALID");
      }
    },
    async claim(letterId) {
      if (!uuid.test(letterId)) throw new Error("FARM_MAIL_LETTER_INVALID");
      const body = await request(`farm/v2/mail/${letterId}/claim`, "POST", { requestId: newRequestId() });
      if (!body || typeof body !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const row = body as Record<string, unknown>;
      if (row.status !== "claimed" && row.status !== "already_claimed") {
        throw new Error("FARM_MAIL_CLAIM_REFUSED");
      }
      const receipt = row.receipt;
      if (!receipt || typeof receipt !== "object") throw new Error("FARM_MAIL_RESPONSE_INVALID");
      const { letterId: confirmed, items } = receipt as Record<string, unknown>;
      // A receipt for another letter means the ledger and the screen disagree.
      if (confirmed !== letterId || !Array.isArray(items)) throw new Error("FARM_MAIL_RESPONSE_INVALID");
      return { status: row.status, items: items.map(attachment) };
    },
  };
}
