import type { IRouter } from "express";
import { isMailId, parseMailClaim, parseMailLetters, type MailClaimOutcome } from "../lib/farm-v2-mail";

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

export type MailDeps = {
  enabled(): boolean;
  list(actor: string): Promise<unknown>;
  read(actor: string, letterId: string): Promise<string>;
  /** One atomic step: attachment grant, letter state and receipt. */
  claim(actor: string, letterId: string, requestId: string): Promise<MailClaimOutcome>;
};

type Req = { method: string; params?: Record<string, string>; body?: unknown; headers?: Record<string, unknown> };
type Res = {
  locals: Record<string, unknown>;
  setHeader(key: string, value: string): void;
  status(code: number): { json(value: unknown): void };
  json(value: unknown): void;
};

function guarded(deps: MailDeps, res: Res, req: Req): string | null {
  res.setHeader("Cache-Control", "private, no-store");
  const actor = res.locals.authenticatedUserId;
  if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
    res.status(403).json({ status: "unverified_identity" });
    return null;
  }
  if (!deps.enabled()) { res.status(503).json({ status: "unavailable" }); return null; }
  if (req.method !== "GET" && req.method !== "POST") { res.status(405).json({ status: "method_not_allowed" }); return null; }
  return actor;
}

/** Mounted only after the Farm V2 launch identity guard. */
export function mountFarmV2Mail(router: IRouter, deps: MailDeps) {
  router.get("/farm/v2/mail", async (req: Req, res: Res) => {
    const actor = guarded(deps, res, req);
    if (!actor) return;
    try {
      res.json({ letters: parseMailLetters(await deps.list(actor)) });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  router.post("/farm/v2/mail/:letterId/read", async (req: Req, res: Res) => {
    const actor = guarded(deps, res, req);
    if (!actor) return;
    const letterId = req.params?.letterId;
    if (!isMailId(letterId)) { res.status(400).json({ status: "invalid_letter" }); return; }
    try {
      const status = await deps.read(actor, letterId);
      if (status === "missing") { res.status(404).json({ status }); return; }
      if (status !== "read") { res.status(503).json({ status: "unavailable" }); return; }
      res.json({ status });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  router.post("/farm/v2/mail/:letterId/claim", async (req: Req, res: Res) => {
    const actor = guarded(deps, res, req);
    if (!actor) return;
    const letterId = req.params?.letterId;
    if (!isMailId(letterId)) { res.status(400).json({ status: "invalid_letter" }); return; }
    const id = requestId(req);
    if (!id) { res.status(400).json({ status: "invalid_request" }); return; }
    try {
      const outcome = await deps.claim(actor, letterId, id);
      if (outcome.status === "missing") { res.status(404).json({ status: outcome.status }); return; }
      if (outcome.status === "warehouse_unavailable" || outcome.status === "grant_failed") {
        res.status(409).json({ status: outcome.status }); return;
      }
      res.json(outcome);
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
}
