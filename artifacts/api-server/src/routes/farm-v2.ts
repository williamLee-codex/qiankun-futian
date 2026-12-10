import { farmV2SpiritOverview } from "../lib/farm-v2-spirit-overview";
import { farmV2LandRowToEntity } from "../lib/farm-v2-mappers";
import type { HarvestCarry } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { computeCaveLingyun } from "../lib/farm-v2-cave-lingyun";
import { createOrdinaryChaosMailbox } from "../lib/farm-v2-ordinary-chaos-mail";
import { createFarmPlanterRewards, FarmPlanterRewardError } from "../lib/farm-v2-planter-rewards";
import { useFarmV2MysticPotUpgrade, useFarmV2PlanterUpgrade, validFarmMysticPotId, validFarmPlanterUpgradeItem } from "../lib/farm-v2-mystic-pot-upgrade";
import { useFarmV2Talisman } from "../lib/farm-v2-talisman";
import { farmRewardTaskRelease, recurringTasksOpen, rewardTaskVisibility } from "../rewards/recurringTaskRelease";
import { runFarmV2QuickAction } from "../lib/farm-v2-quick-action";
import { FARM_V2_QUICK_ACTION_GATES, type FarmV2QuickAction } from "../../../qiankun-farm/src/game/v2/farmV2QuickActionPlan";
import { decodePendingSeedPurchases } from "../lib/farm-v2-seed-recovery";
import { localCoinsEnabled } from "../lib/farm-v2-local-coins";
import {
  readFarmCoinBalances,
  transferFarmCoins,
} from "../lib/farm-v2-bank-http";
import { farmAuthorityContext } from "../lib/farm-v2-authority-context";
import { purchaseFarmV2CoinLand } from "../lib/farm-v2-coin-land-unlock";
import { runFarmV2AuthorizedJson } from "../lib/farm-v2-authorized-json";
import { measureFarmV2Stage, timeFarmV2Function } from "../lib/farm-v2-stage-timing";
import { completeFarmV2Mutation } from "../lib/farm-v2-mutation-snapshot";
import { pool } from "@workspace/db";
import { mutateFarmV2Friend } from "../lib/farm-v2-friend-actions";
import { withFarmFriendAuthority } from "../lib/farm-v2-friend-authority";
import { readFarmV2Friends, visitFarmV2Cave } from "../lib/farm-v2-friends";
import { projectFarmV2BonusSources, projectFarmV2FriendBonusCount } from "../lib/farm-v2-bonus-snapshot";
import { farmFriendBonusEnabled } from "../lib/farm-v2-friend-bonus";
import { mutateFarmV2Workshop } from "../lib/farm-v2-workshop";
import {
  claimFarmV2ChaosSeeds,
  configureFarmV2Farmer,
  settleFarmV2Farmer as rawsettleFarmV2Farmer,
} from "../lib/farm-v2-gameplay";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { withFarmAuthority } from "../lib/farm-v2-authority";
import { Router, type IRouter, type Request, type RequestHandler } from "express";
import { sowFarmV2Land as rawsowFarmV2Land } from "../lib/farm-v2-sow";
import { harvestFarmV2Land as rawharvestFarmV2Land } from "../lib/farm-v2-harvest";
import { requireFarmV2LaunchIdentity } from "../middlewares/farm-v2-launch-auth";
import { farmV2ErrorHandler } from "../middlewares/farm-v2-error-handler";
import { runFarmV2RecoverySweep } from "../lib/farm-v2-recovery-queue";
import {
  farmV2OperatorKeyMatches,
  readFarmV2TransactionHealth,
} from "../lib/farm-v2-transaction-health";
import { ensureFarmV2PlayerInitialized as rawensureFarmV2PlayerInitialized } from "../lib/farm-v2-init";
import { purchaseFarmV2SeedPacks as rawpurchaseFarmV2SeedPacks } from "../lib/farm-v2-seed-purchase";
import { exchangeFarmV2Crops as rawexchangeFarmV2Crops } from "../lib/farm-v2-crop-exchange";
import { reconcileFarmV2PaidAccessFromCore as rawreconcileFarmV2PaidAccessFromCore } from "../lib/farm-v2-paid-access";
import { requestFarmV2PlatformSession } from "../lib/farm-v2-platform";
import { firstPurchaseAuthFailure } from "../lib/farm-v2-first-purchase-auth-diagnostic";
import { farmFirstPurchasePlatformRequest } from "../lib/farm-v2-first-purchase";

const sowFarmV2Land = timeFarmV2Function("domain_sow", rawsowFarmV2Land);
const harvestFarmV2Land = timeFarmV2Function(
  "domain_harvest",
  rawharvestFarmV2Land,
);
const purchaseFarmV2SeedPacks = timeFarmV2Function(
  "domain_purchase",
  rawpurchaseFarmV2SeedPacks,
);
const exchangeFarmV2Crops = timeFarmV2Function(
  "domain_exchange",
  rawexchangeFarmV2Crops,
);
const reconcileFarmV2PaidAccessFromCore = timeFarmV2Function(
  "paid_access",
  rawreconcileFarmV2PaidAccessFromCore,
);
const settleFarmV2Farmer = timeFarmV2Function(
  "snapshot_settle",
  rawsettleFarmV2Farmer,
);
const ensureFarmV2PlayerInitialized = timeFarmV2Function(
  "snapshot_read",
  rawensureFarmV2PlayerInitialized,
);
const router: IRouter = Router();
const paidRefreshRequestId = "farm-v2:core-paid-refresh:v1";

async function hasRecentPaidQualification(userId: string) {
  const result = await pool.query(
    `select 1 from farm_v2_mutation
      where user_id=$1 and request_id=$2
        and action='paid-access:core-authoritative'
        and transaction_state='COMPLETED' and response is not null
        and updated_at between now() - interval '6 hours' and now()`,
    [userId, paidRefreshRequestId],
  );
  return result.rows.length === 1;
}

async function mutationResponse<T extends object>(
  includeSnapshot: boolean,
  userId: string,
  result: T,
) {
  if (!includeSnapshot) return result;
  let farmerHarvestCarry:HarvestCarry[]|undefined;
  return completeFarmV2Mutation({
    mutate: async () => result,
    settle: async () => {
      const settled=await settleFarmV2Farmer({userId,requestId:"login-settle:"+randomUUID()});
      farmerHarvestCarry=settled?.harvestCarry;
    },
    read: async () => {
      const current=await ensureFarmV2PlayerInitialized({userId});
      const projected = {...current,spiritOverview:projectSpiritOverview(current)};
      return farmerHarvestCarry?.length ? {...projected,farmerHarvestCarry} : projected;
    },
  });
}
// Scheduled recovery sweep. It runs without a player session because it repairs
// requests that no session is waiting for, and it fails closed without a secret.
const farmRecoverySweep: RequestHandler = async (req, res, next) => {
  try {
    const secret = process.env.FARM_V2_RECOVERY_CRON_SECRET ?? "";
    const offered =
      req.header("x-farm-recovery-key") ??
      (req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!secret || offered !== secret) {
      res.setHeader("Cache-Control", "no-store");
      res.status(403).json({ error: "RECOVERY_SWEEP_FORBIDDEN" });
      return;
    }
    const result = await runFarmV2RecoverySweep({ limit: 20 });
    const chaosCrystalInbox = await farmPlanterRewards.sweepChaosInbox().catch(() => {
      // The existing recovery response must survive an independent mail failure.
      console.warn("FARM_CRYSTAL_INBOX_SWEEP_UNAVAILABLE");
      return undefined;
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(chaosCrystalInbox ? {...result,chaosCrystalInbox} : result);
  } catch (error) {
    next(error);
  }
};
router.get("/farm/v2/recovery/sweep", farmRecoverySweep);
router.post("/farm/v2/recovery/sweep", farmRecoverySweep);
// Independent, bounded delivery check; ordinary rewards do not wait for the
// operator recovery schedule or for the player to visit Farm.
router.get("/farm/v2/chaos/mail/sweep", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const expected=Buffer.from(process.env.CRON_SECRET ?? "");
  const supplied=Buffer.from(req.header("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? "");
  if (!expected.length || expected.length!==supplied.length || !timingSafeEqual(expected,supplied)) {
    res.status(403).json({error:"ORDINARY_CHAOS_SWEEP_FORBIDDEN"});
    return;
  }
  try {
    res.json(await ordinaryChaosMailbox.sweep() ?? {status:"legacy",processed:0,failed:0});
  } catch {
    console.warn("FARM_ORDINARY_CHAOS_INBOX_SWEEP_UNAVAILABLE");
    res.status(503).json({error:"FARM_ORDINARY_CHAOS_INBOX_UNAVAILABLE"});
  }
});
// Operator-only transaction health. Closed unless an operator key is set, and
// never reachable from a player session.
const farmTransactionHealth: RequestHandler = async (req, res, next) => {
  try {
    const offered =
      req.header("x-farm-admin-key") ??
      (req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!farmV2OperatorKeyMatches(offered)) {
      res.setHeader("Cache-Control", "no-store");
      res.status(403).json({ error: "FARM_ADMIN_FORBIDDEN" });
      return;
    }
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
    const health = await readFarmV2TransactionHealth({
      since: new Date(Date.now() - days * 86400000),
      limit: Number(req.query.limit) || 200,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(health);
  } catch (error) {
    next(error);
  }
};
router.get("/farm/v2/admin/transaction-health", farmTransactionHealth);
// Fail closed before identity validation, database access or session creation.
// Revocation is cleanup only and still passes the existing platform verification.
router.use("/farm/v2", (req, res, next) => {
  const revoking =
    req.method === "POST" &&
    req.path === "/session" &&
    req.body?.action === "revoke";
  if (process.env.FARM_V2_ENTRY_ENABLED === "1" || revoking) {
    next();
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(503).json({ error: "FARM_V2_ENTRY_DISABLED" });
});
const authorizedRoute =
  (
    handler: RequestHandler,
    useRecentQualification: boolean | ((req: Request) => boolean) = false,
  ): RequestHandler =>
  async (req, res, next) => {
    try {
      const requestId =
        req.header("x-request-id") ??
        (req.method === "GET" ? randomUUID() : "");
      if (!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId))
        throw new Error("REQUEST_ID_REQUIRED");
      const useRecent =
        typeof useRecentQualification === "function"
          ? useRecentQualification(req)
          : useRecentQualification;
      const legacy =
        localCoinsEnabled() && useRecent && req.method !== "GET"
          ? await pool.query(
              "select 1 from farm_v2_mutation where user_id=$1 and request_id=$2 and wallet_transaction->'command' is not null and transaction_state <> 'COMPLETED' limit 1",
              [String(res.locals.authenticatedUserId), requestId],
            )
          : { rows: [] };
      if (
        useRecent &&
        !legacy.rows.length &&
        (await hasRecentPaidQualification(
          String(res.locals.authenticatedUserId),
        ))
      ) {
        await handler(req, res, next);
        return;
      }
      await runFarmV2AuthorizedJson(res, next, async (deferredNext) => {
        await withFarmAuthority(
          {
            userId: String(res.locals.authenticatedUserId),
            launchToken: String(res.locals.launchToken),
            requestId,
            action: req.method + ":" + req.path,
          },
          async () => {
            await handler(req, res, deferredNext);
          },
        );
      });
    } catch (error) {
      if (!res.headersSent) next(error);
    }
  };

router.post("/farm/v2/session", async (req, res, next) => {
  try {
    const authorization = req.header("authorization") ?? "";
    const token = authorization.match(/^Bearer +(.+)$/i)?.[1]?.trim();
    if (!token || token.length > 4096) {
      res.status(401).json({ error: "MISSING_LAUNCH_TOKEN" });
      return;
    }
    const action = req.body?.action ?? "exchange";
    if (action !== "exchange" && action !== "revoke") {
      res.status(400).json({ error: "INVALID_FARM_SESSION_REQUEST" });
      return;
    }
    const result = await requestFarmV2PlatformSession(token, action);
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// Do not cache either an authenticated snapshot or a pre-handler identity error.
router.use("/farm/v2/bonuses", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});
router.use("/farm/v2", requireFarmV2LaunchIdentity);
router.get("/farm/v2/first-purchase", async (_req,res,next) => {
 try {
  const result=await farmFirstPurchasePlatformRequest(String(res.locals.launchToken),"status");
  if (result.statusCode === 401) firstPurchaseAuthFailure(res, { platform: result.body });
  res.setHeader("Cache-Control","no-store");
  res.status(result.statusCode).json(result.body);
 } catch(error){next(error);}
});
router.post("/farm/v2/first-purchase/claim", async (req,res,next) => {
 try {
  const {planId,day}=req.body ?? {};
  if(!["A","B","C"].includes(planId)||![1,2,3].includes(day)){
   res.status(400).json({error:"INVALID_PLAN_OR_DAY"});return;
  }
  const result=await farmFirstPurchasePlatformRequest(String(res.locals.launchToken),"claim",planId,day);
  if (result.statusCode === 401) firstPurchaseAuthFailure(res, { platform: result.body });
  res.setHeader("Cache-Control","no-store");
  res.status(result.statusCode).json(result.body);
 } catch(error){next(error);}
});

router.get("/farm/v2/recovery/seeds", async (_req,res,next) => {
  try {
    const result = await pool.query(
      "select request_id,action,wallet_transaction->'command'->>'referenceId' as reference_id,wallet_amount,wallet_currency,wallet_direction from public.farm_v2_mutation where user_id=$1 and action like 'seed-purchase:%' and transaction_state in ('WALLET_PENDING','WALLET_APPLIED') and response is null and wallet_transaction->'command'->>'reason'='farm_seed_purchase' order by created_at limit 10",
      [String(res.locals.authenticatedUserId)],
    );
    res.setHeader("Cache-Control","no-store");
    res.json({purchases:decodePendingSeedPurchases(result.rows)});
  } catch(error) {next(error);}
});

router.post("/farm/v2/recovery", async (req, res, next) => {
  try {
    const requestId = req.header("x-request-id") ?? "";
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId))
      throw new Error("REQUEST_ID_REQUIRED");
    const result = await pool.query(
      "SELECT public.farm_v2_observe_recovery($1::uuid,$2) AS result",
      [String(res.locals.authenticatedUserId), requestId],
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(result.rows[0].result);
  } catch (error) {
    next(error);
  }
});

router.get("/farm/v2/wallet", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await readFarmCoinBalances(String(res.locals.authenticatedUserId)),
    );
  } catch (error) {
    next(error);
  }
});
router.post("/farm/v2/wallet/transfer", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await transferFarmCoins(
        String(res.locals.authenticatedUserId),
        String(req.header("x-request-id") ?? ""),
        req.body?.direction,
        req.body?.amount,
      ),
    );
  } catch (error) {
    next(error);
  }
});
router.get(
  "/farm/v2/state",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      if (!userId) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }

      const launchToken = String(res.locals.launchToken ?? "").trim();
      if (!launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }

      // A recent qualification proves this player was initialized and paid
      // access was checked within the approved six-hour window. New/expired
      // qualifications still initialize and refresh through Core first.
      if (farmAuthorityContext.getStore()) {
        await ensureFarmV2PlayerInitialized({ userId });
        await reconcileFarmV2PaidAccessFromCore({
          userId,
          launchToken,
          requestId: paidRefreshRequestId,
        });
      }
      const settled = await settleFarmV2Farmer({
        userId,
        requestId: "login-settle:" + randomUUID(),
      });
      // Return the committed, post-reconciliation state rather than the
      // pre-reconciliation snapshot.
      const state = await ensureFarmV2PlayerInitialized({ userId });
      res.setHeader("Cache-Control", "no-store");
      const spiritOverview = projectSpiritOverview(state);
      res.json({...state,caveLingyun:computeCaveLingyun(state.player.warehouseState),spiritOverview,
        ...(settled?.harvestCarry?.length?{farmerHarvestCarry:settled.harvestCarry}:{}),
      });
    } catch (error) {
      next(error);
    }
  // A fresh app entry or the player's explicit refresh must observe newly
  // paid Core receipts even while the ordinary gameplay cache is still warm.
  // Only a yes/no flag is accepted; eligibility still comes from Core.
  }, (req) => req.query.refreshPaid !== "1"),
);

router.get(
  "/farm/v2/friends",
  authorizedRoute(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readFarmV2Friends(String(res.locals.launchToken)));
  }),
);
// This is a read-only projection. The shared friend bridge checks the active
// launch session again; do not open an asset authorization transaction.
router.get("/farm/v2/bonuses", async (_req, res) => {
  try {
    const actor=String(res.locals.authenticatedUserId);
    if(farmFriendBonusEnabled()){
      const {rows}=await pool.query("select farm_v2_rewards.read_verified_friend_count($1) as count",[actor]);
      res.json(projectFarmV2FriendBonusCount(rows[0]?.count,true));
    } else {
      const { friends } = await readFarmV2Friends(String(res.locals.launchToken));
      res.json(projectFarmV2BonusSources(friends,actor));
    }
  } catch {
    res.status(503).json({ error: "FARM_BONUS_AUTHORITY_UNAVAILABLE" });
  }
});

const taskRelease = () => farmRewardTaskRelease(process.env.FARM_V2_TASKS_START_AT);

router.get(
  "/farm/v2/friends/:targetId/cave",
  authorizedRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const view = await visitFarmV2Cave({
        launchToken: String(res.locals.launchToken),
        targetId: String(req.params.targetId),
      });
    const { daily, weeklyVisible } = taskRelease();
    let activityRecorded = false;
    if (!daily) try {
      const recorded = await pool.query(
        "select farm_v2_rewards.activity_visit($1,$2) as result",
        [String(res.locals.authenticatedUserId), String(req.params.targetId)],
      );
      activityRecorded = recorded.rows[0]?.result?.status === "ready";
    } catch { console.warn("FARM_ACTIVITY_VISIT_RECORD_FAILED"); }
    const visitId = req.query.taskVisit;
    if (weeklyVisible && typeof visitId === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(visitId)) {
      try {
        await pool.query("select farm_v2_rewards.recurring_task_visit($1,$2,$3) as result",
          [String(res.locals.authenticatedUserId), String(req.params.targetId), visitId]);
      } catch { console.warn("FARM_RECURRING_TASK_VISIT_RECORD_FAILED"); }
    }
    res.json({...view, activityRecorded});
  }),
);
router.post(
  "/farm/v2/workshop",
  authorizedRoute(async (req, res) => {
    const missionId = String(req.body?.missionId ?? "");
    const recurring = taskRelease().weekly;
    if (req.body?.kind === "claimMission" && (/^MISSION_D/.test(missionId) || (recurring && /^MISSION_W/.test(missionId)))) {
      const original = await pool.query(
        "select 1 from public.farm_v2_mutation where user_id=$1 and request_id=$2 and action=$3 limit 1",
        [String(res.locals.authenticatedUserId), String(req.header("x-request-id")), "WORKSHOP:" + JSON.stringify(req.body)],
      );
      if (!original.rows.length) {
        res.status(409).json({error:recurring ? "RECURRING_TASKS_REPLACED_LEGACY" : "DAILY_ACTIVITY_REPLACED"});
        return;
      }
    }
    res.json(
      await mutateFarmV2Workshop({
        userId: String(res.locals.authenticatedUserId),
        requestId: String(req.header("x-request-id")),
        launchToken: String(res.locals.launchToken),
        command: req.body,
      }),
    );
  }),
);

router.post(
  "/farm/v2/chaos/claim",
  authorizedRoute(async (req, res) => {
    const userId = String(res.locals.authenticatedUserId);
    await reconcileFarmV2PaidAccessFromCore({
      userId,
      launchToken: String(res.locals.launchToken),
      requestId: "farm-v2:core-paid-refresh:v1",
    });
    // Only an explicitly legacy database may enter the old warehouse-credit path.
    // Busy, paused or failed mail settlement must never fall through.
    const ordinary = await ordinaryChaosMailbox.queue(userId);
    if(ordinary.status!=="legacy") {
      res.setHeader("Cache-Control","no-store");
      if(ordinary.status==="ineligible" || ordinary.status==="unverified_identity") {
        res.status(403).json({error:"LAND_NOT_ACCESSIBLE"});
      } else if(ordinary.status==="busy") {
        res.status(409).json({error:"CONCURRENT_WALLET_OPERATION"});
      } else {
        res.json(ordinary);
      }
      return;
    }
    res.json(
      await claimFarmV2ChaosSeeds({
        userId,
        requestId: String(req.header("x-request-id")),
      }),
    );
  }),
);
router.post(
  "/farm/v2/farmer/:landId",
  authorizedRoute(async (req, res) => {
    const userId = String(res.locals.authenticatedUserId);
    await reconcileFarmV2PaidAccessFromCore({
      userId,
      launchToken: String(res.locals.launchToken),
      requestId: "farm-v2:core-paid-refresh:v1",
    });
    res.json(
      await configureFarmV2Farmer({
        userId,
        requestId: String(req.header("x-request-id")),
        landId: Number(req.params.landId),
        enabled: req.body?.enabled,
      }),
    );
  }),
);

router.post("/farm/v2/friends/:targetId/actions", async (req, res, next) => {
  try {
    const kind = req.body?.kind;
    if (!["BORROW", "ASSIST"].includes(kind))
      throw new Error("INVALID_FRIEND_REQUEST");
    const input = {
      userId: String(res.locals.authenticatedUserId),
      launchToken: String(res.locals.launchToken),
      targetId: String(req.params.targetId).toLowerCase(),
      requestId: req.header("x-request-id") ?? "",
      kind,
      landId: Number(req.body?.landId),
    };
    const result = await withFarmFriendAuthority(input, () =>
      mutateFarmV2Friend(input),
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post(
  "/farm/v2/quick-actions",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      const launchToken = String(res.locals.launchToken ?? "").trim();
      const requestId = String(req.header("x-request-id") ?? "").trim();
      res.setHeader("Cache-Control", "no-store");
      if (!userId || !launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (!requestId) {
        res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
        return;
      }
      const { action, approval } = req.body ?? {};
      if (typeof action !== "string" || !Object.hasOwn(FARM_V2_QUICK_ACTION_GATES, action)
        || (approval !== undefined && (action !== "smart"
          || (approval !== null && (typeof approval !== "string"
            || !/^[1-5]:[1-9][0-9]{0,2}(,[1-5]:[1-9][0-9]{0,2}){0,4}$/.test(approval)))))) {
        res.status(400).json({ error: "INVALID_FARM_QUICK_ACTION" });
        return;
      }
      if (farmAuthorityContext.getStore()) {
        await reconcileFarmV2PaidAccessFromCore({ userId, launchToken, requestId: paidRefreshRequestId });
      }
      const result = await measureFarmV2Stage("domain_quick_action", () => runFarmV2QuickAction({
        userId, launchToken, requestId, action: action as FarmV2QuickAction, approval,
      }), requestId);
      res.json(await mutationResponse(true, userId, result));
    } catch (error) {
      next(error);
    }
  }, true),
);

router.post(
  "/farm/v2/lands/:landId/sow",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      const requestId = String(req.header("x-request-id") ?? "").trim();
      if (!userId) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (!requestId) {
        res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
        return;
      }

      const launchToken = String(res.locals.launchToken ?? "").trim();
      if (!launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (farmAuthorityContext.getStore()) {
        await reconcileFarmV2PaidAccessFromCore({
          userId,
          launchToken,
          requestId: paidRefreshRequestId,
        });
      }
      const result = await sowFarmV2Land({
        requestId,
        userId,
        landId: Number(req.params.landId),
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(
        await mutationResponse(req.query.snapshot === "1", userId, result),
      );
    } catch (error) {
      next(error);
    }
  }, true),
);

router.post(
  "/farm/v2/lands/:landId/harvest",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      const requestId = String(req.header("x-request-id") ?? "").trim();
      if (!userId) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (!requestId) {
        res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
        return;
      }
      const launchToken = String(res.locals.launchToken ?? "").trim();
      if (!launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      // Like sowing, harvesting may use the approved six-hour paid-access
      // qualification. Expired qualification still refreshes through Core.
      if (farmAuthorityContext.getStore()) {
        await reconcileFarmV2PaidAccessFromCore({
          userId,
          launchToken,
          requestId: paidRefreshRequestId,
        });
      }
      const result = await harvestFarmV2Land({
        requestId,
        userId,
        landId: Number(req.params.landId),
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(
        await mutationResponse(req.query.snapshot === "1", userId, result),
      );
    } catch (error) {
      next(error);
    }
  }, true),
);

router.post(
  "/farm/v2/lands/:landId/unlock",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId);
      const result = await purchaseFarmV2CoinLand({
        userId,
        launchToken: String(res.locals.launchToken),
        requestId: req.header("x-request-id") ?? "",
        landId: Number(req.params.landId),
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(
        await mutationResponse(req.query.snapshot === "1", userId, result),
      );
    } catch (error) {
      next(error);
    }
  }),
);

router.post(
  "/farm/v2/seeds/:landId/purchase",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      const launchToken = String(res.locals.launchToken ?? "").trim();
      const requestId = String(req.header("x-request-id") ?? "").trim();
      if (!userId || !launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (!requestId) {
        res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
        return;
      }
      if (!(await hasRecentPaidQualification(userId))) {
        await reconcileFarmV2PaidAccessFromCore({
          userId,
          launchToken,
          requestId: paidRefreshRequestId,
        });
      }
      const result = await purchaseFarmV2SeedPacks({
        userId,
        launchToken,
        requestId,
        landId: Number(req.params.landId),
        packs: Number(req.body?.packs),
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(
        await mutationResponse(req.query.snapshot === "1", userId, result),
      );
    } catch (error) {
      next(error);
    }
    // Local coin settlement needs no Core wallet operation. Legacy pending
    // journals still establish authority through authorizedRoute's guard.
  }, localCoinsEnabled),
);

router.post(
  "/farm/v2/crops/:landId/exchange",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      const launchToken = String(res.locals.launchToken ?? "").trim();
      const requestId = String(req.header("x-request-id") ?? "").trim();
      if (!userId || !launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (!requestId) {
        res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
        return;
      }
      if (farmAuthorityContext.getStore()) await reconcileFarmV2PaidAccessFromCore({
        userId,
        launchToken,
        requestId: "farm-v2:core-paid-refresh:v1",
      });
      const result = await exchangeFarmV2Crops({
        userId,
        launchToken,
        requestId,
        landId: Number(req.params.landId),
        cropQuantity: Number(req.body?.cropQuantity),
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(
        await mutationResponse(req.query.snapshot === "1", userId, result),
      );
    } catch (error) {
      next(error);
    }
  }, req => localCoinsEnabled() && Number(req.params.landId) < 6),
);

// Never accept paid qualification from the request body. Only Core Wallet
// can supply it; unavailable Core authority fails closed.
router.post(
  "/farm/v2/internal/effective-paid/reconcile",
  authorizedRoute(async (req, res, next) => {
    try {
      const userId = String(res.locals.authenticatedUserId ?? "").trim();
      const launchToken = String(res.locals.launchToken ?? "").trim();
      const requestId = String(req.header("x-request-id") ?? "").trim();
      if (!userId || !launchToken) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      if (!requestId) {
        res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
        return;
      }
      const result = await reconcileFarmV2PaidAccessFromCore({
        userId,
        launchToken,
        requestId,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  }),
);

// Sign-in actions share the established farm launch identity middleware above.
// The player identity and cycle are always resolved on the server.
router.post("/farm/v2/consumables/use", authorizedRoute(async (req,res,next) => {
  res.setHeader("Cache-Control","no-store");
  if (process.env.FARM_V2_TALISMAN_ENABLED !== "1" || !recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT)) { res.status(404).json({error:"FARM_TALISMAN_NOT_OPEN"}); return; }
  const item=req.body?.item;
  const landId=req.body?.landId ?? null;
  if ((item !== "farm_protection_1h" && item !== "double_harvest" && item !== "instant_harvest") ||
      (item === "farm_protection_1h" ? landId !== null :
       landId !== null && (!Number.isInteger(landId) || landId < 1 || landId > 6))) {
    res.status(400).json({error:"INVALID_FARM_TALISMAN"}); return;
  }
  const requestId=String(req.header("x-request-id") ?? "").trim();
  if(!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)){res.status(400).json({error:"REQUEST_ID_REQUIRED"});return;}
  const userId=String(res.locals.authenticatedUserId);
  try {
    const result=await useFarmV2Talisman({userId,requestId,item,landId});
    res.json(result);
  } catch(error) {
    const cause=error as {message?:string; cause?:{message?:string}};
    const reason=cause.cause?.message ?? cause.message;
    if(reason && ["FARM_TALISMAN_NO_STOCK","FARM_TALISMAN_LAND_ALREADY_ARMED","FARM_TALISMAN_NO_ELIGIBLE_LANDS","FARM_TALISMAN_REFRESH_REQUIRED","LAND_NOT_HARVESTABLE","WORKSHOP_RECOVERY_REQUIRED","REQUEST_ID_ACTION_MISMATCH"].includes(reason)){
      res.status(409).json({error:reason}); return;
    }
    next(error);
  }
},true));

function projectSpiritOverview(state: Awaited<ReturnType<typeof ensureFarmV2PlayerInitialized>>) {
  return farmV2SpiritOverview({
    petState:state.player.petState,
    qualification:farmAuthorityContext.getStore()?.qualification ?? state.player.effectivePaidCrystals,
    now:Date.now(),
    warehouse:state.player.warehouseState as Parameters<typeof farmV2SpiritOverview>[0]["warehouse"],
    lands:state.lands.map(farmV2LandRowToEntity),
    firstFarmEnteredAt:state.player.firstFarmEnteredAt instanceof Date ? state.player.firstFarmEnteredAt.getTime() : null,
  });
}

const mysticPotUpgradePermission = "coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.upgrade_mystic_pot(text,text,text)'),'EXECUTE'),false)";
const planterUpgradePermission = "coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.upgrade_planter_pot(text,text,text,text)'),'EXECUTE'),false) AND coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.read_planter_upgrades(text)'),'EXECUTE'),false)";
const planterUpgradeConflicts = ["FARM_MYSTIC_POT_NOT_ELIGIBLE","FARM_TALISMAN_NO_STOCK","WORKSHOP_RECOVERY_REQUIRED","REQUEST_ID_ACTION_MISMATCH","MUTATION_IN_PROGRESS","MUTATION_RECOVERY_REQUIRED","FARM_PLANTER_UPGRADE_USE_NEW_CLIENT"];
router.post("/farm/v2/consumables/planter-upgrade", authorizedRoute(async (req,res,next) => {
  res.setHeader("Cache-Control","no-store");
  const { potId, itemId } = req.body ?? {};
  if (!validFarmMysticPotId(potId) || !validFarmPlanterUpgradeItem(itemId) || Object.keys(req.body ?? {}).length !== 2) {
    res.status(400).json({error:"INVALID_FARM_MYSTIC_POT_UPGRADE"}); return;
  }
  const requestId=String(req.header("x-request-id") ?? "").trim();
  if(!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)){
    res.status(400).json({error:"REQUEST_ID_REQUIRED"});return;
  }
  try {
    const capability=await pool.query("select "+planterUpgradePermission+" as enabled");
    if(capability.rows[0]?.enabled!==true){
      res.status(404).json({error:"FARM_MYSTIC_POT_UPGRADE_NOT_OPEN"});return;
    }
    res.json(await useFarmV2PlanterUpgrade({userId:String(res.locals.authenticatedUserId),requestId,potId,itemId}));
  } catch(error) {
    const cause=error as {message?:string; cause?:{message?:string}};
    const reason=cause.cause?.message ?? cause.message;
    if (reason && planterUpgradeConflicts.includes(reason)){
      res.status(409).json({error:reason}); return;
    }
    next(error);
  }
},true));

router.post("/farm/v2/consumables/mystic-pot", authorizedRoute(async (req,res,next) => {
  res.setHeader("Cache-Control","no-store");
  const potId=req.body?.potId;
  if (!validFarmMysticPotId(potId) || Object.keys(req.body).length!==1) {
    res.status(400).json({error:"INVALID_FARM_MYSTIC_POT_UPGRADE"}); return;
  }
  const requestId=String(req.header("x-request-id") ?? "").trim();
  if(!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)){
    res.status(400).json({error:"REQUEST_ID_REQUIRED"});return;
  }
  try {
    const capability=await pool.query("select "+mysticPotUpgradePermission+" as enabled");
    if(capability.rows[0]?.enabled!==true){
      res.status(404).json({error:"FARM_MYSTIC_POT_UPGRADE_NOT_OPEN"});return;
    }
    res.json(await useFarmV2MysticPotUpgrade({userId:String(res.locals.authenticatedUserId),requestId,potId}));
  } catch(error) {
    const cause=error as {message?:string; cause?:{message?:string}};
    const reason=cause.cause?.message ?? cause.message;
    if (reason && planterUpgradeConflicts.includes(reason)){
      res.status(409).json({error:reason}); return;
    }
    next(error);
  }
},true));


const farmRandomYellowPotRequest = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Follows the reward-claim routes: launch identity is already verified; the RPC owns the lock and checks the owner.
router.post("/farm/v2/consumables/random-yellow-pot", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const requestId = req.body?.requestId;
  if (typeof requestId !== "string" || !farmRandomYellowPotRequest.test(requestId) ||
      req.header("x-request-id") !== requestId || Object.keys(req.body).length !== 1) {
    res.status(400).json({error:"INVALID_FARM_RANDOM_POT_REQUEST"}); return;
  }
  const userId = String(res.locals.authenticatedUserId ?? "").trim();
  if (!userId) { res.status(401).json({error:"AUTH_REQUIRED"}); return; }
  try {
    const capability = await pool.query("select coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.redeem_random_yellow_pot(text,uuid)'),'EXECUTE'),false) as enabled");
    if (capability.rows[0]?.enabled !== true) {
      res.status(404).json({error:"FARM_RANDOM_POT_NOT_OPEN"}); return;
    }
    const read = await pool.query("select farm_v2_rewards.redeem_random_yellow_pot($1,$2::uuid) as result",[userId,requestId]);
    const result = read.rows[0]?.result;
    if (!result || !["redeemed","already_redeemed","missing_item","unverified_identity"].includes(result.status)) {
      throw new Error("FARM_RANDOM_POT_UNEXPECTED_RECEIPT");
    }
    res.json(result);
  } catch (error) {
    const cause = error as {message?:string; cause?:{message?:string}};
    const reason = cause.cause?.message ?? cause.message;
    if (reason === "WORKSHOP_RECOVERY_REQUIRED" || reason === "FARM_RANDOM_POT_INVALID_WORKSHOP") {
      res.status(409).json({error:reason}); return;
    }
    next(error);
  }
});

// These routes use the authenticated launch actor; request bodies cannot select a player.
const ordinaryChaosMailbox = createOrdinaryChaosMailbox((sql, params) => pool.query(sql, params));
const farmPlanterRewards = createFarmPlanterRewards((sql, params) => pool.query(sql, params));

router.post("/farm/v2/consumables/random-earth-pot", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json(await farmPlanterRewards.redeemEarth(String(res.locals.authenticatedUserId ?? ""),
      req.body, req.header("x-request-id")));
  } catch (error) {
    if (error instanceof FarmPlanterRewardError) {
      res.status(error.status).json({error:error.message}); return;
    }
    next(error);
  }
});

router.post("/farm/v2/chaos-crystal/sync", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.body != null && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length !== 0)) {
    res.status(400).json({error:"INVALID_FARM_CHAOS_CRYSTAL_REQUEST"}); return;
  }
  try {
    res.json(await farmPlanterRewards.settleChaos(String(res.locals.authenticatedUserId ?? "")));
  } catch (error) {
    if (error instanceof FarmPlanterRewardError) {
      res.status(error.status).json({error:error.message}); return;
    }
    next(error);
  }
});


router.get("/farm/v2/consumables", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const read = await pool.query("select farm_v2_rewards.read_consumables($1) as result, "+planterUpgradePermission+" as planter_upgrade_usable", [String(res.locals.authenticatedUserId)]);
    const data = read.rows[0]?.result;
    if (data?.status !== "ready") {
      res.status(409).json({status:"unverified_identity"}); return;
    }
    const enabled = process.env.FARM_V2_TALISMAN_ENABLED === "1";
    const result = enabled ? await pool.query("select farm_v2_rewards.read_active_talismans($1) as active", [String(res.locals.authenticatedUserId)]) : null;
    const earthVouchers = await farmPlanterRewards.readEarthBalance(String(res.locals.authenticatedUserId ?? ""));
    const planterUpgradeUsable = read.rows[0]?.planter_upgrade_usable === true;
    const planter = planterUpgradeUsable
      ? (await pool.query("select farm_v2_rewards.read_planter_upgrades($1) as result", [String(res.locals.authenticatedUserId)])).rows[0]?.result
      : undefined;
    res.json({...data.items,...(earthVouchers === undefined ? {} : {random_earth_pot:earthVouchers}),earth_upgrade:planter?.earth_upgrade ?? 0,planterUpgradeUsable,usable:enabled && recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT),
      mysticUpgradeUsable: false,
      activeEffects: result?.rows[0]?.active ?? {protectionExpiresAt:null,doubleLandIds:[]} });
  } catch (error) { next(error); }
});

router.get("/farm/v2/tasks", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const release = taskRelease();
    if (!release.weeklyVisible) { res.json({ status: "legacy" }); return; }
    const lookup = await pool.query("select farm_v2_rewards.recurring_tasks($1) as result", [String(res.locals.authenticatedUserId)]);
    const data = lookup.rows[0]?.result ?? {status: "not_initialized"};
    res.status(data.status === "unverified_identity" ? 409 : 200).json(rewardTaskVisibility(data, release));
  } catch (error) { next(error); }
});
router.post("/farm/v2/tasks/claim", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const release = taskRelease();
    const {period, taskId, periodKey} = req.body ?? {};
    const parsed = typeof periodKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(periodKey)
      ? new Date(periodKey + "T00:00:00Z") : null;
    if ((period !== "daily" && period !== "weekly") || typeof taskId !== "string" ||
        !/^(plant|harvest|trade|visit|borrow|feed|talisman|synthesize|assist|all)$/.test(taskId) ||
        !parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== periodKey) {
      res.status(400).json({status: "invalid_claim"}); return;
    }
    if (!(period === "daily" ? release.daily : release.weekly)) { res.status(409).json({ status: "legacy" }); return; }
    const lookup = await pool.query("select farm_v2_rewards.recurring_tasks($1,$2,$3,$4::date) as result",
      [String(res.locals.authenticatedUserId), period, taskId, periodKey]);
    res.json(rewardTaskVisibility(lookup.rows[0]?.result ?? {status: "not_initialized"}, release));
  } catch (error) { next(error); }
});

router.get("/farm/v2/activity", async (_req, res, next) => {
  try {
    const result = await pool.query("select farm_v2_rewards.activity($1,'status',null) as result", [String(res.locals.authenticatedUserId)]);
    res.setHeader("Cache-Control", "no-store");
    const data = result.rows[0]?.result ?? {status:"not_ready"};
    res.status(data.status === "unverified_identity" ? 409 : 200).json(data);
  } catch (error) { next(error); }
});
router.post("/farm/v2/activity/claim", async (req, res, next) => {
  try {
    if (taskRelease().daily) {
      res.status(409).json({status: "replaced_by_farm_tasks"}); return;
    }
    const milestone = req.body?.milestone;
    if (![30,60,100].includes(milestone)) {
      res.status(400).json({error:"INVALID_ACTIVITY_MILESTONE"}); return;
    }
    const result = await pool.query("select farm_v2_rewards.activity($1,'claim',$2) as result", [String(res.locals.authenticatedUserId),milestone]);
    res.setHeader("Cache-Control", "no-store");
    res.json(result.rows[0]?.result ?? {status:"not_ready"});
  } catch (error) { next(error); }
});
router.post("/farm/v2/activity/inspect", async (req, res, next) => {
  try {
    if (taskRelease().daily) {
      res.status(409).json({status: "replaced_by_farm_tasks"}); return;
    }
    const kind = req.body?.kind;
    if (kind !== "warehouse" && kind !== "pet") {
      res.status(400).json({error:"INVALID_ACTIVITY_INSPECTION"}); return;
    }
    const result = await pool.query("select farm_v2_rewards.activity($1,$2,null) as result", [String(res.locals.authenticatedUserId),kind === "warehouse" ? "inspect_warehouse" : "inspect_pet"]);
    res.setHeader("Cache-Control", "no-store");
    res.json(result.rows[0]?.result ?? {status:"not_ready"});
  } catch (error) { next(error); }
});

router.get("/farm/v2/signin", async (_req, res, next) => {
  try {
    const result = await pool.query(
      "select farm_v2_rewards.signin($1,'status',null) as result",
      [String(res.locals.authenticatedUserId)],
    );
    const data = result.rows[0]?.result ?? { status: "not_initialized" };
    res.setHeader("Cache-Control", "no-store");
    res.status(data.status === "ready" ? 200 : 409).json(data);
  } catch (error) { next(error); }
});

router.post("/farm/v2/signin/:action", async (req, res, next) => {
  try {
    const action = String(req.params.action);
    if (!["claim", "makeup", "perfect"].includes(action)) {
      res.status(404).json({ status: "unknown_action" }); return;
    }
    const day = action === "makeup" ? req.body?.cycleDay : null;
    if (action === "makeup" && (!Number.isInteger(day) || day < 1 || day > 30)) {
      res.status(400).json({ status: "invalid_cycle_day" }); return;
    }
    const result = await pool.query(
      "select farm_v2_rewards.signin($1,$2,$3) as result",
      [String(res.locals.authenticatedUserId), action, day],
    );
    const data = result.rows[0]?.result ?? { status: "not_initialized" };
    res.setHeader("Cache-Control", "no-store");
    res.status(["unverified_identity", "player_not_found", "not_initialized", "incomplete"].includes(data.status) ? 409 : 200).json(data);
  } catch (error) { next(error); }
});

router.use("/farm/v2", farmV2ErrorHandler);

export default router;

