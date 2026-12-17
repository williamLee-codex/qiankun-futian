import type { IRouter } from "express";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sku = /^[a-z]+(?:-[a-z]+)*$/;
const knownErrors = new Set([
  "FARM_FRUIT_SKU_UNKNOWN", "FARM_FRUIT_QUANTITY", "FARM_FRUIT_STOCK_EXHAUSTED", "FARM_FRUIT_REQUEST_CONFLICT",
  "FARM_FRUIT_BALANCE_INSUFFICIENT", "FARM_FRUIT_AMOUNT_OVERFLOW", "FARM_FRUIT_LEDGER_DRIFT",
  "FARM_FRUIT_PIECE_OWNED", "FARM_FRUIT_PIECE_QUANTITY", "FARM_FRUIT_WAREHOUSE_LIMIT",
  "FARM_FRUIT_SPECIES_SELECTION", "FARM_FRUIT_FULFILLMENT_UNAVAILABLE", "FARM_FRUIT_FULFILLMENT_RECONCILIATION_REQUIRED",
]);

function orderBody(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("FARM_FRUIT_INPUT");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).length !== (value.sku === "select-heaven-planter" ? 4 : 3) || !Object.hasOwn(value, "sku") ||
      !Object.hasOwn(value, "quantity") || !Object.hasOwn(value, "requestId"))
    throw new Error("FARM_FRUIT_INPUT");
  const { sku: id, quantity, requestId } = value;
  if (typeof id !== "string" || !sku.test(id) || id.length > 40) throw new Error("FARM_FRUIT_INPUT");
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 99)
    throw new Error("FARM_FRUIT_INPUT");
  if (typeof requestId !== "string" || !uuid.test(requestId)) throw new Error("FARM_FRUIT_INPUT");
  const selectedSpecies: unknown = value.selectedSpecies;
  if (id === "select-heaven-planter" && (!Object.hasOwn(value, "selectedSpecies") ||
      !Array.isArray(selectedSpecies) || quantity > 2 || selectedSpecies.length !== quantity ||
      selectedSpecies.some(x => !Number.isInteger(x) || x < 1 || x > 6))) throw new Error("FARM_FRUIT_INPUT");
  return { sku: id, quantity, requestId: requestId.toLowerCase(),
    selectedSpecies: id === "select-heaven-planter" ? selectedSpecies as number[] : undefined };
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  for (const code of knownErrors) if (message.includes(code)) return { code, status: 409 };
  if (message === "FARM_FRUIT_INPUT") return { code: message, status: 400 };
  return { code: "FARM_FRUIT_UNAVAILABLE", status: 503 };
}

/**
 * Mounted only after the Farm V2 launch identity guard. Balance and stock are
 * decided by the database function so no client value can fund an order.
 */
export function mountFarmTerraceFruitShop(router: IRouter, deps: {
  query(sql: string, values: unknown[]): Promise<{ rows: unknown[] }>;
  enabled(): boolean;
}) {
  router.all("/farm/v2/terrace/fruit-shop", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "TERRACE_FRUIT_FARM_IDENTITY_REQUIRED" }); return;
    }
    if (!deps.enabled()) { res.status(503).json({ error: "TERRACE_FRUIT_CLOSED" }); return; }
    if (req.method !== "GET" && req.method !== "POST") {
      res.status(405).json({ error: "TERRACE_FRUIT_METHOD" }); return;
    }
    try {
      if (req.method === "GET") {
        if (Object.keys(req.query).length) { res.status(400).json({ error: "TERRACE_FRUIT_INPUT" }); return; }
        const { rows } = await deps.query("select farm_v2_terrace_fruit_shop_view($1::uuid) as result", [actor]);
        res.json((rows[0] as { result?: unknown } | undefined)?.result ?? null); return;
      }
      if (Object.keys(req.query).length) throw new Error("FARM_FRUIT_INPUT");
      const order = orderBody(req.body);
      const args = [actor, order.requestId, order.sku, order.quantity];
      const { rows } = await deps.query(
        order.selectedSpecies
          ? "select farm_v2_terrace_fruit_shop_order($1::uuid,$2::uuid,$3::text,$4::int,$5::int[]) as result"
          : "select farm_v2_terrace_fruit_shop_order($1::uuid,$2::uuid,$3::text,$4::int) as result",
        order.selectedSpecies ? [...args, order.selectedSpecies] : args,
      );
      const result = rows.length===1?(rows[0] as { result?:unknown } | undefined)?.result:null;
      const receipt = result && typeof result==="object" && !Array.isArray(result) ? result as Record<string,unknown> : null;
      // Unknown outcomes must reuse the original order intent on retry.
      // A successful shop response has to confirm this exact request.
      if(!receipt||receipt.status!=="ordered"||receipt.requestId!==order.requestId||
         receipt.sku!==order.sku||receipt.quantity!==order.quantity)
        throw new Error("FARM_FRUIT_UNCONFIRMED");
      if (order.selectedSpecies) {
        const delivery = receipt.delivery as { pots?: unknown } | null | undefined;
        const pots = delivery?.pots;
        const chosen = receipt.selectedSpecies;
        if (!Array.isArray(chosen) || chosen.length !== order.quantity ||
            !Array.isArray(pots) || pots.length !== order.quantity ||
            !order.selectedSpecies.every((species, i) => chosen[i] === species &&
              pots[i]?.species === species && pots[i]?.grade === "天" &&
              typeof pots[i]?.id === "string" && uuid.test(pots[i].id)) ||
            new Set(pots.map(pot => String(pot.id).toLowerCase())).size !== order.quantity)
          throw new Error("FARM_FRUIT_UNCONFIRMED");
      } else if (Object.hasOwn(receipt, "selectedSpecies")) throw new Error("FARM_FRUIT_UNCONFIRMED");
      res.json(receipt);
    } catch (error) {
      const { code, status } = failure(error);
      res.status(status).json({ error: code });
    }
  });
}
