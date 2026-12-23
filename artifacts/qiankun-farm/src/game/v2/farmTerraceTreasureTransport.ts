import { FarmV2ApiError } from "./farmV2ApiClient.ts";

export type TreasureSnapshot = {
  status: "ok";
  slots: (string | null)[];
  owned: string[];
  pieces: string[];
};
/** An edit the server may already have committed; it must be retried with the same id. */
export type TreasurePendingEdit = { slot: number; piece: string | null; requestId: string };
export type FarmTreasureTransport = {
  read(): Promise<TreasureSnapshot>;
  edit(slot: number, piece: string | null, requestId?: string): Promise<TreasureSnapshot>;
  pending?(): TreasurePendingEdit[];
};

export function parseTreasureSnapshot(raw: unknown): TreasureSnapshot {
  const code = "FARM_TREASURE_RESPONSE_INVALID";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(code);
  const value = raw as Record<string, unknown>;
  if (value.status !== "ok" || !Array.isArray(value.slots) || value.slots.length !== 3) throw new Error(code);
  const pieces = (input: unknown, length: number | null) => {
    if (!Array.isArray(input) || (length !== null && input.length !== length)) throw new Error(code);
    return input.map(entry => {
      if (typeof entry !== "string" || !/^\d{2}$/.test(entry)) throw new Error(code);
      return entry;
    });
  };
  return {
    status: "ok",
    slots: value.slots.map(entry => entry === null ? null : pieces([entry], 1)[0]!),
    owned: pieces(value.owned, null).sort(),
    pieces: pieces(value.pieces, null),
  };
}

const messages: Record<string, string> = {
  FARM_TREASURE_NOT_OWNED: "尚未擁有此陳設物",
  FARM_TREASURE_PIECE_IN_USE: "此陳設物已擺在另一個位置",
  FARM_TREASURE_SLOT_INVALID: "陳設位不正確",
  FARM_TREASURE_PIECE_UNKNOWN: "查無此陳設物",
  FARM_TREASURE_UNAVAILABLE: "仙緣珍藏暫時無法使用",
  TERRACE_TREASURE_CLOSED: "仙緣珍藏尚未開放",
  TERRACE_TREASURE_FARM_IDENTITY_REQUIRED: "請先由農場入口登入",
};
export function terraceTreasureErrorText(code: string): string {
  return messages[code] ?? "陳設失敗，請稍後再試";
}

export function treasureTransport(
  request: (path: string, method: "GET" | "POST", body?: unknown, originalRequestId?: string) => Promise<unknown>,
  newRequestId: () => string,
  pending?: () => TreasurePendingEdit[],
): FarmTreasureTransport {
  return {
    read: async () => parseTreasureSnapshot(await request("farm/v2/terrace/treasure-display", "GET")),
    edit: async (slot, piece, requestId = newRequestId()) => parseTreasureSnapshot(
      await request("farm/v2/terrace/treasure-display", "POST", { slot, piece, requestId }, requestId),
    ),
    ...(pending ? { pending } : {}),
  };
}

export function terraceTreasureErrorCode(error: unknown): string {
  if (error instanceof FarmV2ApiError) return error.code;
  return error instanceof Error ? error.message : "";
}
