import type { IRouter } from "express";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sessionToken = /^fvs1\.[A-Za-z0-9_-]{43}$/;
const routePaths = {
  ASSIST: "/farm/v2/friends/assist-all-proof",
  BORROW: "/farm/v2/friends/borrow-all-proof",
} as const;
type Kind = keyof typeof routePaths;
type PlayerRequest = { mode: "start" | "receipt"; requestId: string; kind: Kind };
type Dependencies = {
  ready(): boolean;
  /** Server-verified immutable candidate origin, not inferred from request forwarding headers. */
  origin(): string;
  batch(request: Request, input: PlayerRequest): Promise<Response>;
  /** Hosted candidate authenticates the original Bearer with its private Core. */
  isolatedLaunch?: true;
};

function isEmptyRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Reflect.ownKeys(value).length === 0;
}

/** Mount only in the explicitly factory-bound candidate router, after the
 * existing Farm launch identity middleware. No persona/targets/roster from HTTP. */
export function mountFarmFriendBatchCandidate(router: IRouter, deps: Dependencies) {
  for (const kind of Object.keys(routePaths) as Kind[]) {
    const path = routePaths[kind];
    router.all(path, async (req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      if (!deps.ready()) { res.status(404).json({ error: "FRIEND_BATCH_NOT_ENABLED" }); return; }
      const mode = req.method === "POST" ? "start" : req.method === "GET" ? "receipt" : null;
      if (!mode) { res.status(405).json({ error: "FRIEND_BATCH_METHOD" }); return; }

      const actor = res.locals.authenticatedUserId;
      const launch = deps.isolatedLaunch ? /^Bearer (fvs1\.[A-Za-z0-9_-]{43})$/.exec(req.get("authorization")??"")?.[1] : res.locals.launchToken;
      if ((deps.isolatedLaunch ? req.get("x-launch-token")!==undefined :
          res.locals.authenticatedAppId !== "qiankun-futian" || typeof actor !== "string" || !uuid.test(actor)) ||
          typeof launch !== "string" || !sessionToken.test(launch)) {
        res.status(401).json({ error: "INVALID_LAUNCH_IDENTITY" }); return;
      }
      const requestId = req.get("x-request-id");
      if (!requestId || !uuid.test(requestId) || Object.keys(req.query).length ||
          req.originalUrl !== "/api" + path ||
          (mode === "start" && !isEmptyRecord(req.body)) ||
          (mode === "receipt" && req.body !== undefined && !isEmptyRecord(req.body))) {
        res.status(400).json({ error: "INVALID_FRIEND_REQUEST" }); return;
      }

      const stop = new AbortController();
      const cancelled = () => { if (!res.finished) stop.abort(); };
      if (req.aborted) stop.abort();
      req.once("aborted", cancelled);
      res.once("close", cancelled);
      try {
        const origin = deps.origin();
        if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin) || stop.signal.aborted) {
          res.status(404).json({ error: "FRIEND_BATCH_NOT_ENABLED" }); return;
        }
        const call = new Request(origin + "/api" + path, {
          method: req.method, headers: { Authorization: "Bearer " + launch },
          signal: stop.signal,
        });
        // An existing request ID always reopens its durable plan; it never
        // authorizes another debit merely because the browser sent POST again.
        const response = await deps.batch(call, { mode, requestId, kind });
        res.status(response.status).json(await response.json());
      } catch {
        res.status(503).json({ error: "FRIEND_BATCH_ATTEMPT_UNCONFIRMED" });
      } finally {
        req.off("aborted", cancelled);
        res.off("close", cancelled);
      }
    });
  }
}
