import type { IRouter } from "express";

type ReadReleasedRoster = (viewer: string, token: string, query: unknown) => Promise<unknown>;

// Mount after the Farm launch identity middleware. This restores the 0051
// read-only projection, not the isolated batch borrow/assist proof routes.
export function mountFarmV2ReleasedRosterStatus(router: IRouter, read: ReadReleasedRoster) {
  router.get("/farm/v2/friends/status", async (req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (process.env.FARM_V2_RELEASED_ROSTER_STATUS !== "1") {
      res.status(404).json({ error: "FARM_FRIEND_STATUS_UNAVAILABLE" });
      return;
    }
    const token = String(res.locals.launchToken);
    if (!/^fvs1\.[A-Za-z0-9_-]{43}$/.test(token)) {
      res.status(401).json({ error: "FARM_SESSION_NOT_ACTIVE" });
      return;
    }
    try {
      res.json(await read(String(res.locals.authenticatedUserId).toLowerCase(), token, req.query));
    } catch (error) {
      next(error);
    }
  });
}
