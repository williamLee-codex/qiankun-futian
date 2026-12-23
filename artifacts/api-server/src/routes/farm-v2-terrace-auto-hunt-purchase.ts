import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
import type { IRouter, RequestHandler } from "express";

export const TERRACE_AUTO_HUNT_PURCHASE_PATH = "/farm/v2/terrace/auto-hunt/purchase";
export const TERRACE_AUTO_HUNT_PURCHASE_SQL = "select farm_v2_terrace.purchase_auto_hunt_with_attempt_v1($1::uuid,$2::uuid,$3::text) as result";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = /^[A-Za-z0-9._:-]{1,120}$/;
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

type Query = (sql: string, bindings: [string, string]) => Promise<{ rows: { result?: unknown }[] }>;
type Deps = { rolloutReady: () => boolean; query?: Query; env?: Record<string, string | undefined> };

/** Mount only after Farm launch identity. rolloutReady must be server-owned. */
export function createFarmTerraceAutoHuntPurchase(deps: Deps): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const env = deps.env ?? process.env;
    if (env.FARM_V2_TERRACE_AUTO_HUNT_ENABLED !== "1" ||
        env.FARM_V2_TERRACE_AUTO_HUNT_PURCHASE_ENABLED !== "1" || !deps.rolloutReady() || !deps.query) {
      res.status(404).json({ error: "FARM_AUTO_HUNT_PURCHASE_DISABLED" }); return;
    }
    const actor = res.locals.authenticatedUserId;
    if (res.locals.authenticatedAppId !== "qiankun-futian" || typeof actor !== "string" || !uuid.test(actor)) {
      res.status(403).json({ error: "FARM_AUTO_HUNT_PURCHASE_IDENTITY_REQUIRED" }); return;
    }
    const requestId = req.header("x-request-id");
    if (req.method !== "POST" || hasUnexpectedTerraceQuery(req) ||
        !requestId || !key.test(requestId) || !record(req.body) ||
        Object.keys(req.body).length !== 1 || req.body.requestId !== requestId) {
      res.status(400).json({ error: "FARM_AUTO_HUNT_PURCHASE_INVALID" }); return;
    }
    try {
      // The approved product is permanent: SQL uses an actor/product key. A different
      // HTTP requestId can never create a second debit. No client argument chooses a wallet, price or team.
      const { rows } = await deps.query(TERRACE_AUTO_HUNT_PURCHASE_SQL, [actor.toLowerCase(), requestId]);
      const value = rows.length === 1 ? rows[0]?.result : undefined;
      if (record(value)) {
        const status = value.status;
        if ((status === "purchased" || status === "already_owned") &&
            typeof value.transactionId === "string" && uuid.test(value.transactionId)) {
          res.status(200).json({ status, requestId, transactionId: value.transactionId }); return;
        }
        if (status === "closed") { res.status(404).json({ error: "FARM_AUTO_HUNT_PURCHASE_DISABLED" }); return; }
        if (status === "identity_required") { res.status(403).json({ error: "FARM_AUTO_HUNT_PURCHASE_IDENTITY_REQUIRED" }); return; }
        if (status === "insufficient_funds" || status === "wallet_not_active") {
          res.status(409).json({ status, requestId }); return;
        }
      }
    } catch { /* Keep transient DB failures indeterminate and private. */ }
    res.status(503).json({ error: "FARM_AUTO_HUNT_PURCHASE_UNCONFIRMED", requestId });
  };
}

export function mountFarmTerraceAutoHuntPurchase(router: Pick<IRouter, "post">, deps: Deps) {
  router.post(TERRACE_AUTO_HUNT_PURCHASE_PATH, createFarmTerraceAutoHuntPurchase(deps));
}
