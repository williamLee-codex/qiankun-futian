import type { IRouter } from "express";
import { drawRandomPot, isRandomPotGrade, randomPotPath, type RandomPotGrade } from "../lib/farm-v2-random-pot";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requestId(req: { body?: unknown; headers?: Record<string, unknown> }): string | null {
  const body = req.body;
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const value = (body as Record<string, unknown>).requestId;
    if (typeof value === "string" && uuid.test(value)) return value.toLowerCase();
  }
  const header = req.headers?.["x-request-id"];
  return typeof header === "string" && uuid.test(header) ? header.toLowerCase() : null;
}

export type RandomPotDeps = {
  enabled(grade: RandomPotGrade): boolean;
  /** One atomic step: voucher debit, draw, warehouse grant and receipt. */
  redeem(actor: string, grade: RandomPotGrade, requestId: string, species: number): Promise<
    | { status: "redeemed" | "already_redeemed"; reward: { id: string; species: number; grade: string } }
    | { status: "missing_item" | "recovery_required" }
  >;
};

/** Mounted only after the Farm V2 launch identity guard. */
export function mountFarmV2RandomPot(router: IRouter, deps: RandomPotDeps) {
  const handler = (grade: RandomPotGrade) => async (req: {
    method: string; body?: unknown; headers?: Record<string, unknown>;
  }, res: {
    locals: Record<string, unknown>; setHeader(k: string, v: string): void;
    status(code: number): { json(value: unknown): void }; json(value: unknown): void;
  }) => {
    res.setHeader("Cache-Control", "private, no-store");
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ status: "unverified_identity" }); return;
    }
    if (!deps.enabled(grade)) { res.status(503).json({ status: "unavailable" }); return; }
    if (req.method !== "POST") { res.status(405).json({ status: "method_not_allowed" }); return; }
    const id = requestId(req);
    if (!id) { res.status(400).json({ status: "invalid_request" }); return; }
    try {
      const drawn = drawRandomPot({ grade });
      const outcome = await deps.redeem(actor, grade, id, drawn.species);
      if (!("reward" in outcome)) { res.status(409).json(outcome); return; }
      // A replay keeps the stored pot, so only a mismatch signals a broken ledger.
      if (outcome.reward.grade !== grade || !Number.isInteger(outcome.reward.species)
          || outcome.reward.id !== `pot-${outcome.reward.species}-${grade}`) {
        res.status(503).json({ status: "recovery_required" }); return;
      }
      res.json(outcome);
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  };
  router.post(randomPotPath("黃"), handler("黃"));
  router.post(randomPotPath("地"), handler("地"));
}

export { isRandomPotGrade };
