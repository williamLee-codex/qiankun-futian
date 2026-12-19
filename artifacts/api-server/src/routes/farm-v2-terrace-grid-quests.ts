import type { IRouter, RequestHandler } from "express";

export const TERRACE_GRID_QUESTS_PATH = "/farm/v2/terrace/grid/quests";
const farmUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const medals = [
  { code: "open-mountain", label: "開山破障", target: 1 },
  { code: "move-mountain", label: "移山撼岳", target: 3 },
  { code: "limitless", label: "天工無極", target: 10 },
] as const;

type SettledRankSource = {
  authority: "eligible_settled_break_championships";
  actorId: string;
  /** Count distinct closed weeks with an eligible, awarded rank-one finish for actorId. */
  wins: number;
};

type QuestsProvider = (actorId: string) => Promise<SettledRankSource | null>;

function eligibleWins(value: unknown, actor: string): number | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const source = value as Partial<SettledRankSource>;
  if (source.authority !== "eligible_settled_break_championships" ||
      source.actorId !== actor ||
      typeof source.wins !== "number" || !Number.isSafeInteger(source.wins) || source.wins < 0) return;
  return source.wins;
}

export function createFarmTerraceGridQuests(deps: {
  enabled: () => boolean;
  readSettledBreakingChampionships: QuestsProvider;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller: unknown = res.locals.authenticatedUserId;
    if (typeof caller !== "string" || !farmUuid.test(caller) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "TERRACE_QUESTS_FARM_IDENTITY_REQUIRED" }); return;
    }
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      res.status(405).json({ error: "TERRACE_QUESTS_METHOD_NOT_ALLOWED" }); return;
    }
    if (Object.keys(req.query).length || req.body != null) {
      res.status(400).json({ error: "TERRACE_QUESTS_INVALID_REQUEST" }); return;
    }
    try {
      if (!deps.enabled()) { res.status(503).json({ error: "TERRACE_QUESTS_UNAVAILABLE" }); return; }
      const actor = caller.toLowerCase();
      const wins = eligibleWins(await deps.readSettledBreakingChampionships(actor), actor);
      if (wins !== undefined) {
        res.json({
          treasure_hunt: [], // Approved treasure hunting is a drop, not a claimable quest.
          medals: medals.map(({ code, label, target }) => ({
            code, label, target, progress: Math.min(wins, target),
            claimed: false, earned: wins >= target,
          })),
        });
        return;
      }
    } catch {
      // Do not expose database details, other actors, or any chest record.
    }
    res.status(503).json({ error: "TERRACE_QUESTS_UNAVAILABLE" });
  };
}

/** Mount after existing Farm launch-session middleware. With no attested provider the route stays closed. */
export function mountFarmTerraceGridQuests(
  router: Pick<IRouter, "get">,
  readSettledBreakingChampionships?: QuestsProvider,
) {
  router.get(TERRACE_GRID_QUESTS_PATH, createFarmTerraceGridQuests({
    enabled: () => readSettledBreakingChampionships !== undefined &&
      process.env.FARM_V2_TERRACE_GRID_664_ENABLED === "1",
    readSettledBreakingChampionships: readSettledBreakingChampionships ?? (async () => null),
  }));
}
