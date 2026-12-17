import type { IRouter } from "express";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const knownErrors = new Set([
  "FARM_TREASURE_SLOT_INVALID", "FARM_TREASURE_PIECE_UNKNOWN",
  "FARM_TREASURE_NOT_OWNED", "FARM_TREASURE_PIECE_IN_USE",
  "FARM_TREASURE_LOCKED", "FARM_TREASURE_REQUEST_CONFLICT", "FARM_TREASURE_UNCHANGED",
]);

function editBody(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("FARM_TREASURE_INPUT");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).length !== 3 || !Object.hasOwn(value, "slot") ||
      !Object.hasOwn(value, "piece") || !Object.hasOwn(value, "requestId"))
    throw new Error("FARM_TREASURE_INPUT");
  const { slot, piece, requestId } = value;
  if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 1 || slot > 3)
    throw new Error("FARM_TREASURE_INPUT");
  if (piece !== null && (typeof piece !== "string" || !/^0[1-9]$/.test(piece)))
    throw new Error("FARM_TREASURE_INPUT");
  if (typeof requestId !== "string" || !uuid.test(requestId)) throw new Error("FARM_TREASURE_INPUT");
  return { slot, piece: piece as string | null, requestId: requestId.toLowerCase() };
}

/** Mounted only after the Farm V2 launch identity guard. */
export function mountFarmTerraceTreasureDisplay(router: IRouter, deps: {
  query(sql: string, values: unknown[]): Promise<{ rows: unknown[] }>;
  enabled(): boolean;
}) {
  router.all("/farm/v2/terrace/treasure-display", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "TERRACE_TREASURE_FARM_IDENTITY_REQUIRED" }); return;
    }
    if (!deps.enabled()) { res.status(503).json({ error: "TERRACE_TREASURE_CLOSED" }); return; }
    if (req.method !== "GET" && req.method !== "POST") {
      res.status(405).json({ error: "TERRACE_TREASURE_METHOD" }); return;
    }
    try {
      // Vercel rewrites can add routing metadata to req.query. Neither read nor
      // write takes query parameters; only the verified actor and exact JSON body apply.
      if (req.method === "GET") {
        const { rows } = await deps.query("select farm_v2_terrace_treasure_snapshot($1::uuid) as result", [actor]);
        res.json((rows[0] as { result?: unknown } | undefined)?.result ?? null); return;
      }
      const edit = editBody(req.body);
      const { rows } = await deps.query(
        "select farm_v2_terrace_treasure_display_edit($1::uuid,$2::uuid,$3::int,$4::text) as result",
        [actor, edit.requestId, edit.slot, edit.piece],
      );
      res.json((rows[0] as { result?: unknown } | undefined)?.result ?? null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const code = [...knownErrors].find(candidate => message.includes(candidate));
      if (code) { res.status(409).json({ error: code }); return; }
      if (message === "FARM_TREASURE_INPUT") { res.status(400).json({ error: message }); return; }
      res.status(503).json({ error: "FARM_TREASURE_UNAVAILABLE" });
    }
  });
}
