import type { IRouter } from "express";
import { projectMountainReadOnly } from "../lib/farm-v2-mountain-read-projection";

type ReadVerifiedMountain = (ownerId: string) => Promise<{ ownerId: string; snapshot: unknown; plantReady?: boolean } | null>;
const farmSession = /^fvs1\.[A-Za-z0-9_-]{43}$/;
const ownerId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

/** Mounted only after Farm identity middleware. Never infer totals using
 * legacy species flags or a synthetic empty history while the ledger is absent.
 */
export function mountFarmV2MountainRead(router: IRouter, readVerified?: ReadVerifiedMountain) {
  router.get("/farm/v2/mountain/state", async (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { authenticatedUserId, authenticatedAppId, launchToken } = res.locals;
    if (typeof authenticatedUserId !== "string" || !ownerId.test(authenticatedUserId) ||
        typeof launchToken !== "string" || !farmSession.test(launchToken)) {
      res.status(401).json({ error: "FARM_SESSION_NOT_ACTIVE" });
      return;
    }
    if (authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "APP_TOKEN_MISMATCH" });
      return;
    }
    try {
      const owner = authenticatedUserId.toLowerCase();
      const verified = await readVerified?.(owner);
      if (verified?.ownerId === owner) {
        const { status, ...data } = projectMountainReadOnly(verified.snapshot);
        if (status === "ok") {
          res.json(verified.plantReady === true ? {...data,plantEnabled:true,plantMode:"workshop"} : data);
          return;
        }
      }
    } catch {
      // Failed snapshot reads and malformed records are not evidence of zero progress.
    }
    res.status(503).json({ error: "MOUNTAIN_AUTHORITY_UNAVAILABLE" });
  });
}
