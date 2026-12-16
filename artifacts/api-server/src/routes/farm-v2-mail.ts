import type { IRouter } from "express";
import {
  isInboxId, isInboxView, openAttachmentCount, parseInboxAction, parseInboxItem, parseInboxPage,
} from "../lib/farm-v2-mail";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MailDeps = {
  enabled(): boolean;
  /** Authoritative platform inbox; the farm stores no mailbox of its own. */
  read(actor: string, view: string, before: string | null, id?: string): Promise<unknown>;
  action(actor: string, action: "read" | "claim", messageId: string | null): Promise<unknown>;
};

type Req = { method: string; params?: Record<string, string>; query?: Record<string, unknown>; body?: unknown };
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

const statusCode: Record<string, number> = {
  not_found: 404, invalid: 400, invalid_cursor: 400, unavailable: 503, inbox_unavailable: 503,
};

/** Mounted only after the Farm V2 launch identity guard. */
export function mountFarmV2Mail(router: IRouter, deps: MailDeps) {
  router.get("/farm/v2/mail", async (req: Req, res: Res) => {
    const actor = guarded(deps, res, req);
    if (!actor) return;
    const view = req.query?.view ?? "all";
    const before = req.query?.before;
    const id = req.query?.id;
    if (id !== undefined && id !== null) {
      if (!isInboxId(id)) { res.status(400).json({ status: "invalid_message" }); return; }
      try {
        res.json({ item: parseInboxItem(await deps.read(actor, "all", null, id)) });
      } catch (error) {
        const unavailable = (error as Error).message === "INBOX_UNAVAILABLE";
        res.status(503).json({ status: unavailable ? "inbox_unavailable" : "unavailable" });
      }
      return;
    }
    if (!isInboxView(view)) { res.status(400).json({ status: "invalid_view" }); return; }
    if (before !== undefined && before !== null && typeof before !== "string") {
      res.status(400).json({ status: "invalid_cursor" }); return;
    }
    try {
      res.json(parseInboxPage(await deps.read(actor, view, typeof before === "string" ? before : null)));
    } catch (error) {
      const unavailable = (error as Error).message === "INBOX_UNAVAILABLE";
      res.status(503).json({ status: unavailable ? "inbox_unavailable" : "unavailable" });
    }
  });

  const act = (action: "read" | "claim") => async (req: Req, res: Res) => {
    const actor = guarded(deps, res, req);
    if (!actor) return;
    const messageId = req.params?.messageId;
    if (!isInboxId(messageId)) { res.status(400).json({ status: "invalid_message" }); return; }
    try {
      const result = parseInboxAction(await deps.action(actor, action, messageId));
      const code = statusCode[result.status];
      if (code) { res.status(code).json(result); return; }
      res.json(result);
    } catch (error) {
      const unavailable = (error as Error).message === "INBOX_UNAVAILABLE";
      res.status(503).json({ status: unavailable ? "inbox_unavailable" : "unavailable" });
    }
  };

  router.post("/farm/v2/mail/:messageId/read", act("read"));
  router.post("/farm/v2/mail/:messageId/claim", act("claim"));
}

export { openAttachmentCount };
