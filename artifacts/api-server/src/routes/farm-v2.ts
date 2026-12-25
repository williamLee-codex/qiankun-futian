import { createContinuationHandler, continuationReady, CONTINUATION_PATH } from "./farm-v2-terrace-continuation";
import { createNativeGonggongPanel,GONGGONG_PANEL_PATH } from "./farm-v2-terrace-native-gonggong-panel";
import { createFarmTerraceAutoStatus, createFarmTerraceAutoToggle, parseNativeAutoToggleIntent, TERRACE_AUTO_CONTROL_PATH, TERRACE_AUTO_STATUS_SQL, TERRACE_AUTO_TOGGLE_SQL } from "./farm-v2-terrace-auto-control";
import { createNativeRandomHandler, nativeRandomReady, RANDOM_STATUS_PATH, RANDOM_MATCH_PATH } from "./farm-v2-terrace-native-random";
import { verifiedTerraceEventIdentity } from "./farm-v2-terrace-event-identity";
import { computeCaveLingyun } from "../lib/farm-v2-cave-lingyun";
import { createFarmTerraceAutoSweep, TERRACE_AUTO_SWEEP_SQL } from "./farm-v2-terrace-auto-sweep";
import { createFarmTerraceAutoHuntPurchase, TERRACE_AUTO_HUNT_PURCHASE_PATH } from "./farm-v2-terrace-auto-hunt-purchase";
import { createNameDeedHandler, nameDeedReady, NAME_DEED_STATUS_PATH, NAME_DEED_PURCHASE_PATH } from "./farm-v2-terrace-name-deed";
import { canonicalMountainWorkshop, canonicalMountainWorkshopReady } from "../lib/farm-v2-mountain-canonical-workshop";
import { mountFarmV2MountainRead } from "./farm-v2-mountain-read";
import { projectFarmHarvestCarryOverview } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { readFarmHarvestEnrollment } from "../lib/farm-v2-harvest-carry-policy";
import { readCommittedFarmV2SpiritStatus } from "../lib/farm-v2-spirit-status";
import { createFarmTerraceStageHud } from "./farm-v2-terrace-stage-hud";
import { timingSafeEqual as chaosTimingSafeEqual } from "node:crypto";
import { createOrdinaryChaosMailbox, createFarmPlanterRewards, FarmPlanterRewardError } from "../lib/farm-v2-chaos-mail-0051";
import { ordinaryChaosClaim } from "../lib/farm-v2-ordinary-chaos-delivery";
import { useFarmV2Talisman } from "../lib/farm-v2-talisman";
import { recurringTasksOpen } from "../rewards/recurringTaskRelease";
import { runFarmV2QuickAction } from "../lib/farm-v2-quick-action";
import { FARM_V2_QUICK_ACTION_GATES, type FarmV2QuickAction } from "../../../qiankun-farm/src/game/v2/farmV2QuickActionPlan";
import { decodePendingSeedPurchases } from "../lib/farm-v2-seed-recovery";
import { localCoinsEnabled } from "../lib/farm-v2-local-coins";
import { readFarmV2Capabilities, guardFarmTerraceOrdinaryCreate, farmTerraceGonggongEnabled, farmTerraceAutoControlEnabled } from "../lib/farm-v2-capabilities";
import { hasUnexpectedTerraceQuery } from "./farm-v2-terrace-query";
import { isTerraceTeamNameTransportSafe } from "./farm-v2-terrace-team-name";
import { readFarmCoinBalances, readFarmTransferStatus, settleFarmTransfer, transferFarmCoins } from "../lib/farm-v2-bank-http";
import { createFarmTerraceGridWrite } from "./farm-v2-terrace-grid-writes";
import { createFarmTerraceGridRead } from "./farm-v2-terrace-grid";
import { createManualTerraceTap } from "./farm-v2-terrace-manual-tap";
import { createNativeTalisman } from "./farm-v2-terrace-native-talisman";
import { createNativeTalismanPanel } from "./farm-v2-terrace-native-talisman-panel";
import { createNativeGonggong } from "./farm-v2-terrace-native-gonggong";
import { farmAuthorityContext } from "../lib/farm-v2-authority-context";
import { purchaseFarmV2CoinLand } from "../lib/farm-v2-coin-land-unlock";
import { runFarmV2AuthorizedJson } from "../lib/farm-v2-authorized-json";
import { measureFarmV2Stage, timeFarmV2Function } from "../lib/farm-v2-stage-timing";
import { completeFarmV2Mutation } from "../lib/farm-v2-mutation-snapshot";
import { db, pool } from "@workspace/db";
import { mountFarmTerraceGridQuests, terraceBreakMedalSource, terraceBreakMedalsAvailable } from "./farm-v2-terrace-grid-quests";
import { createNativeTerraceBoardsRead } from "./farm-v2-native-terrace-boards";
import { mountFarmTerraceChest } from "./farm-v2-terrace-chest";
import { mountFarmTerraceFruitShop } from "./farm-v2-terrace-fruit-shop";
import { mountFarmTerraceTreasureDisplay } from "./farm-v2-terrace-treasure-display";
import { mountFarmV2Merit } from "./farm-v2-merit";
import { mountFarmV2RandomPot } from "./farm-v2-random-pot";
import { makeTaskCounter, periodBounds } from "../lib/farm-v2-task-counter";
import { runFarmV2RankMailSweep } from "../lib/farm-v2-rank-mail-sweep";
import { createFarmV2RankProductionRead } from "../lib/farm-v2-rank-production-read";
import { gateFarmV2RankRead, registerFarmV2RankReadRoutes } from "../lib/farm-v2-rank-read";
import { mountFarmV2PlanterVouchers } from "./farm-v2-planter-vouchers";
import { readFarmV2Consumables } from "./farm-v2-consumables-read";
import { useFarmV2PlanterUpgrade, useFarmV2MysticPotUpgrade, validFarmMysticPotId, validFarmPlanterUpgradeItem } from "../lib/farm-v2-mystic-pot-upgrade";
import { mutateFarmV2Friend } from "../lib/farm-v2-friend-actions";
import { withFarmFriendAuthority } from "../lib/farm-v2-friend-authority";
import { readFarmV2Friends, readReleasedFriendRosterStatus, visitFarmV2Cave } from "../lib/farm-v2-friends";
import { projectFarmV2BonusSources } from "../lib/farm-v2-bonus-sources";
import { mountFarmV2ReleasedRosterStatus } from "./farm-v2-released-roster";
import { mutateFarmV2Workshop } from "../lib/farm-v2-workshop";
import {
  claimFarmV2ChaosSeeds,
  configureFarmV2Farmer,
  settleFarmV2Farmer as rawsettleFarmV2Farmer,
} from "../lib/farm-v2-gameplay";
import { randomUUID } from "node:crypto";
import { withFarmAuthority } from "../lib/farm-v2-authority";
import { Router, type IRouter, type Request, type RequestHandler } from "express";
import { sowFarmV2Land as rawsowFarmV2Land } from "../lib/farm-v2-sow";
import { harvestFarmV2Land as rawharvestFarmV2Land } from "../lib/farm-v2-harvest";
import { requireFarmV2LaunchIdentity } from "../middlewares/farm-v2-launch-auth";
import { farmV2ErrorHandler } from "../middlewares/farm-v2-error-handler";
import { runFarmV2RecoverySweep } from "../lib/farm-v2-recovery-queue";
import {
  farmRecoverySweepAuthorized,
  farmRecoverySweepOffered,
} from "../lib/farm-v2-recovery-sweep-auth";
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

const countFarmTask = makeTaskCounter((sql, values) => pool.query(sql, values as unknown[]));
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

async function withCurrentSpiritStatus<T extends {player:{userId:string;petState:unknown;effectivePaidCrystals:number;firstFarmEnteredAt:unknown;warehouseState:unknown}}>(state:T) {
  const {userId,petState,effectivePaidCrystals}=state.player;
  const authority=farmAuthorityContext.getStore();
  const now=Date.now();
  const spiritOverview=await readCommittedFarmV2SpiritStatus(db,{
    userId,petState,effectivePaidCrystals:authority?.userId===userId ? authority.qualification : effectivePaidCrystals,
    now,
  });
  const harvestCarryOverview=projectFarmHarvestCarryOverview({
    active:process.env.FARM_V2_ADDITIVE_HARVEST_ENABLED==="1" && await readFarmHarvestEnrollment(db,now)!==undefined,
    now,firstFarmEnteredAt:state.player.firstFarmEnteredAt instanceof Date ? state.player.firstFarmEnteredAt.getTime() : 0,
    warehouse:state.player.warehouseState as Parameters<typeof projectFarmHarvestCarryOverview>[0]["warehouse"],
    spiritYieldPercent:spiritOverview.fixedYieldEnabled ?
      spiritOverview.active?.id==="\u5c0b\u661f\u72ac" ? 10 : spiritOverview.active?.id==="\u4e7e\u5764\u9e92\u9e9f" ? 15 : 0 : 0,
  });
  return {...state,spiritOverview,...harvestCarryOverview ? {harvestCarryOverview} : {}};
}

async function mutationResponse<T extends object>(
  includeSnapshot: boolean,
  userId: string,
  result: T,
) {
  if (!includeSnapshot) return result;
  return completeFarmV2Mutation({
    mutate: async () => result,
    settle: () =>
      settleFarmV2Farmer({ userId, requestId: "login-settle:" + randomUUID() }),
    read: async () => withCurrentSpiritStatus(await ensureFarmV2PlayerInitialized({ userId })),
  });
}
// Scheduled recovery sweep. Vercel Cron calls it as GET with the CRON_SECRET
// bearer, the manual operator entry calls it with x-farm-recovery-key. It runs
// without a player session because it repairs requests that no session is
// waiting for, and it fails closed when no secret is configured.
const farmRecoverySweep: RequestHandler = async (req, res, next) => {
  try {
    const offered = farmRecoverySweepOffered({
      key: req.header("x-farm-recovery-key"),
      authorization: req.header("authorization"),
    });
    if (!farmRecoverySweepAuthorized(offered)) {
      res.setHeader("Cache-Control", "no-store");
      res.status(403).json({ error: "RECOVERY_SWEEP_FORBIDDEN" });
      return;
    }
    const result = await runFarmV2RecoverySweep({ limit: 20 });
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (error) {
    next(error);
  }
};
const chaosMailOn = () => process.env.FARM_V2_CHAOS_MAIL_V2 === "1";
const ordinaryChaosMailbox = createOrdinaryChaosMailbox((sql, params) => pool.query(sql, params));
const farmPlanterRewards = createFarmPlanterRewards((sql, params) => pool.query(sql, params));
router.get("/farm/v2/chaos/mail/sweep", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!chaosMailOn()) {
    res.status(404).json({ error: "FARM_CHAOS_MAIL_DISABLED" });
    return;
  }
  const expected = Buffer.from(process.env.CRON_SECRET ?? "");
  const provided = Buffer.from(req.header("authorization")?.match(/^Bearer ([^\s]{1,256})$/i)?.[1] ?? "");
  if (!expected.length || expected.length !== provided.length || !chaosTimingSafeEqual(expected, provided)) {
    res.status(403).json({ error: "FARM_CHAOS_MAIL_SWEEP_FORBIDDEN" });
    return;
  }
  const settled = await Promise.allSettled([ordinaryChaosMailbox.sweep(), farmPlanterRewards.sweepChaosInbox()]);
  const result = settled.map((outcome) => outcome.status === "fulfilled" ? outcome.value : void 0);
  if (result.some((value) => value === void 0)) {
    res.status(503).json({ error: "FARM_CHAOS_MAIL_SWEEP_UNAVAILABLE" });
    return;
  }
  res.json({ ordinary: result[0], crystal: result[1] });
});
router.get("/farm/v2/terrace/auto-hunt/sweep", createFarmTerraceAutoSweep(async () => {
  const { rows } = await pool.query(TERRACE_AUTO_SWEEP_SQL);
  if (rows.length !== 1) throw new Error("FARM_TERRACE_AUTO_SWEEP_RESULT_MISSING");
  return rows[0]?.result;
}));
router.get("/farm/v2/rank-settlement/sweep", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = await runFarmV2RankMailSweep({execute:statement=>db.execute(statement)},req.header("authorization"));
    res.status(result.status).json(result.body);
  } catch(error) {
    next(error);
  }
});
router.get("/farm/v2/recovery/sweep", farmRecoverySweep);
router.post("/farm/v2/recovery/sweep", farmRecoverySweep);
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

router.use("/farm/v2/bonuses", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});
router.use("/farm/v2/rankings", gateFarmV2RankRead());
router.use("/farm/v2", requireFarmV2LaunchIdentity);
const continuationDeps={ready:()=>continuationReady(process.env), query:(sql:string,args:unknown[])=>pool.query(sql,args), authority:()=>farmAuthorityContext.getStore()};
const continuationChoice=createContinuationHandler(continuationDeps,"choice"), continuationAuthorized=authorizedRoute(continuationChoice);
router.get(CONTINUATION_PATH,createContinuationHandler(continuationDeps,"read"));
router.post(CONTINUATION_PATH,(req,res,next)=>continuationDeps.ready()?continuationAuthorized(req,res,next):continuationChoice(req,res,next));
const nativeRandomDeps={ready:()=>nativeRandomReady(process.env),query:(sql:string,args:unknown[])=>pool.query(sql,args),authority:()=>farmAuthorityContext.getStore()};
router.get(RANDOM_STATUS_PATH,createNativeRandomHandler(nativeRandomDeps,'read'));
for(const [path,mode] of [[RANDOM_STATUS_PATH,'opt-in'],[RANDOM_MATCH_PATH,'match']] as const){
 const handler=createNativeRandomHandler(nativeRandomDeps,mode),authorized=authorizedRoute(handler);
 router.post(path,(req,res,next)=>nativeRandomDeps.ready()?authorized(req,res,next):handler(req,res,next));
}
const nameDeedDeps = {ready:()=>nameDeedReady(process.env), query:(sql:string,args:string[])=>pool.query(sql,args), authority:()=>farmAuthorityContext.getStore()};
const nameDeedPurchase = createNameDeedHandler(nameDeedDeps,"purchase");
const nameDeedAuthorizedPurchase = authorizedRoute(nameDeedPurchase);
router.get(NAME_DEED_STATUS_PATH,createNameDeedHandler(nameDeedDeps,"read"));
router.post(NAME_DEED_PURCHASE_PATH,(req,res,next)=>nameDeedDeps.ready()?nameDeedAuthorizedPurchase(req,res,next):nameDeedPurchase(req,res,next));
const autoHuntPurchaseReady = () => process.env.FARM_V2_TERRACE_AUTO_HUNT_ENABLED === "1" &&
  process.env.FARM_V2_TERRACE_AUTO_HUNT_PURCHASE_ENABLED === "1" &&
  process.env.FARM_V2_TERRACE_NATIVE_AUTO_RELEASED === "1";
const autoHuntPurchaseHandler = createFarmTerraceAutoHuntPurchase({
  rolloutReady: autoHuntPurchaseReady,
  query: async (sql, [actor, requestId]) => {
    const attempt = farmAuthorityContext.getStore();
    if (!attempt || attempt.userId !== actor || attempt.participants !== undefined) {
      return { rows: [{ result: { status: "identity_required" } }] };
    }
    return pool.query(sql, [actor, attempt.operationId, requestId]);
  },
});
const authorizedAutoHuntPurchase = authorizedRoute(autoHuntPurchaseHandler);
router.post(TERRACE_AUTO_HUNT_PURCHASE_PATH, (req, res, next) =>
  autoHuntPurchaseReady() ? authorizedAutoHuntPurchase(req, res, next) : autoHuntPurchaseHandler(req, res, next));
const autoControlDeps = {
  controlReady: () => farmTerraceAutoControlEnabled(process.env),
  enableReady: () => process.env.FARM_V2_TERRACE_NATIVE_AUTO_RELEASED==="1" &&
    process.env.FARM_V2_TERRACE_AUTO_HUNT_ENABLED==="1" && process.env.FARM_V2_TERRACE_AUTO_SWEEP_ENABLED==="1",
  purchaseReady: autoHuntPurchaseReady,
  read: async (actor:string,team:string,week:string) => {
    const {rows}=await pool.query(TERRACE_AUTO_STATUS_SQL,[actor,team,week]);
    return rows.length===1?rows[0].result:null;
  },
  toggle: async (actor:string,id:string,team:string,week:string,seatedAt:string,enable:boolean,revision:number) => {
    const attempt=farmAuthorityContext.getStore();
    if(!attempt||attempt.userId!==actor||attempt.participants!==undefined)return {status:"identity_required"};
    // Existing authority function owns receipt replay before run and entitlement
    // checks. Never pass a client-provided actor or permit ID.
    const {rows}=await pool.query(TERRACE_AUTO_TOGGLE_SQL,[actor,attempt.operationId,id,team,week,seatedAt,enable,revision]);
    return rows.length===1?rows[0].result:null;
  },
};
router.get(TERRACE_AUTO_CONTROL_PATH,createFarmTerraceAutoStatus(autoControlDeps));
const autoToggleHandler=createFarmTerraceAutoToggle(autoControlDeps);
const authorizedAutoToggle=authorizedRoute(autoToggleHandler);
router.post(TERRACE_AUTO_CONTROL_PATH,(req,res,next)=>{
 const intent=parseNativeAutoToggleIntent(req);
 return autoControlDeps.controlReady()&&intent&&(!intent.enabled||autoControlDeps.enableReady())
   ?authorizedAutoToggle(req,res,next):autoToggleHandler(req,res,next);
});
const mountainWorkshopReady = canonicalMountainWorkshopReady(() => pool.connect());
mountFarmV2MountainRead(router, async owner => {
  const { rows } = await pool.query(
    "SELECT public.farm_v2_mountain_canonical_snapshot($1::uuid) AS result", [owner]);
  const result = rows.length === 1 ? rows[0].result : null;
  if (!result) return null;
  let plantReady = false;
  if (result.ownerId === owner && result.plantOpen === true &&
      process.env.FARM_V2_MOUNTAIN_CANONICAL_WORKSHOP_ENABLED === "1") {
    try { plantReady = await mountainWorkshopReady(); } catch { /* keep reads available */ }
  }
  return {ownerId:result.ownerId,snapshot:result.snapshot,plantReady};
});
router.get("/farm/v2/terrace/hud", createFarmTerraceStageHud(() => process.env.FARM_V2_TERRACE_STAGE_HUD_ENABLED === "1", (sql, params) => pool.query(sql, params)));
router.post("/farm/v2/terrace/grid/event",(req,res,next)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(process.env.FARM_V2_TERRACE_GRID_664_ENABLED!=="1" || process.env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED!=="1" || process.env.FARM_V2_TERRACE_NATIVE_EVENT_ENABLED!=="1"){
    res.status(404).json({error:"FARM_TERRACE_EVENT_CLOSED"});return;
  }
  const body=req.body, scope=body?.scope;
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const id=req.header("x-request-id")??"";
  if(hasUnexpectedTerraceQuery(req) || !body || Array.isArray(body) ||
     Object.keys(body).length!==3 || !scope || Array.isArray(scope) || Object.keys(scope).length!==3 ||
     body.requestId!==id || !/^[A-Za-z0-9._:-]{1,120}$/.test(id) ||
     typeof body.ambient!=="string" || !/^ambient-0[1-6]$/.test(body.ambient) ||
     typeof scope.teamId!=="string" || !uuid.test(scope.teamId) ||
     typeof scope.week!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(scope.week) ||
     !Number.isInteger(scope.layer) || scope.layer<1 || scope.layer>13){
    res.status(400).json({error:"FARM_TERRACE_EVENT_INVALID_INTENT"});return;
  }
  next();
},authorizedRoute(async(req,res)=>{
  const actor=String(res.locals.authenticatedUserId), access=farmAuthorityContext.getStore();
  if(res.locals.authenticatedAppId!=="qiankun-futian" || !access || access.userId!==actor){
    res.status(403).json({error:"FARM_TERRACE_EVENT_IDENTITY_REQUIRED"});return;
  }
  const {scope,ambient,requestId}=req.body;
  try {
    const {rows}=await pool.query(
      "select farm_v2_terrace.interact_with_authorization_v1($1::uuid,$2::uuid,$3::text,$4::uuid,$5::date,$6::smallint,$7::text) as result",
      [actor,access.operationId,requestId,scope.teamId,scope.week,scope.layer,ambient]);
    const value=rows.length===1 ? rows[0].result as Record<string,unknown> : undefined;
    const remaining=value?.remaining, day=value?.day_key;
    if(value?.ambient_id===ambient && value.week_key===scope.week && typeof day==="string" &&
       /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isInteger(remaining) && Number(remaining)>=0 && Number(remaining)<=2) {
      if(value.status==="none" && value.tier==="none"){
        res.json({status:"none",remaining});return;
      }
      const event=value.event;
      if(value.status==="ok" && event && typeof event==="object" && !Array.isArray(event) &&
         verifiedTerraceEventIdentity(event as Record<string,unknown>)){
        const e=event as Record<string,unknown>;
        res.json({status:"ok",remaining,event:{event_id:e.event_id,sprite_code:e.sprite_code,at:e.at,tier:e.tier,label:e.label}});return;
      }
    }
    if(value?.status==="identity_required"){res.status(403).json({error:"FARM_TERRACE_EVENT_IDENTITY_REQUIRED"});return;}
    if(["weekly_closed","wrong_layer","daily_limit"].includes(String(value?.status))){
      res.status(409).json({error:"FARM_TERRACE_EVENT_NOT_AVAILABLE",status:value?.status});return;
    }
  } catch { /* Do not disclose stored rewards or PostgreSQL errors before settlement. */ }
  res.status(503).json({error:"FARM_TERRACE_EVENT_UNCONFIRMED"});
}));
mountFarmTerraceChest(router, pool);
mountFarmTerraceFruitShop(router, {
  query: (sql, values) => pool.query(sql, values as unknown[]),
  enabled: () => process.env.FARM_V2_TERRACE_FRUIT_SHOP_ENABLED === "1",
});
mountFarmTerraceTreasureDisplay(router, {
  query: (sql, values) => pool.query(sql, values as unknown[]),
  enabled: () => process.env.FARM_V2_TERRACE_TREASURE_DISPLAY_ENABLED === "1",
});
mountFarmV2RandomPot(router, {
  enabled: () => process.env.FARM_V2_RANDOM_POT_ENABLED === "1",
  redeem: async (actor, grade, requestId, species) => {
    const { rows } = await pool.query(
      "select farm_v2_random_pot_redeem($1::uuid,$2::uuid,$3::text,$4::int) as result", [actor, requestId, grade, species]);
    return ((rows[0] as { result?: unknown } | undefined)?.result ?? { status: "missing_item" }) as never;
  },
});
mountFarmV2Merit(router, {
  enabled: () => process.env.FARM_V2_MERIT_ENABLED === "1",
  now: () => Date.now(),
  wallet: async actor => {
    const { rows } = await pool.query("select farm_v2_merit_wallet($1::uuid) as coins", [actor]);
    const coins = (rows[0] as { coins?: unknown } | undefined)?.coins;
    if (typeof coins !== "number" || !Number.isSafeInteger(coins) || coins < 0) throw new Error("MERIT_WALLET_UNAVAILABLE");
    return coins;
  },
  donations: async actor => {
    const { rows } = await pool.query("select farm_v2_merit_donations($1::uuid) as result", [actor]);
    return ((rows[0] as { result?: unknown } | undefined)?.result ?? []) as never;
  },
  mountains: async actor => {
    const { rows } = await pool.query("select farm_v2_merit_mountains($1::uuid) as result", [actor]);
    return ((rows[0] as { result?: unknown } | undefined)?.result ?? []) as never;
  },
  ownership: async actor => {
    const { rows } = await pool.query("select public.farm_v2_merit_owned_realms($1::uuid) as result", [actor]);
    const result = (rows[0] as { result?: { medals?: unknown; furnishings?: unknown } } | undefined)?.result;
    if (!result || !Array.isArray(result.medals) || !Array.isArray(result.furnishings) ||
        !result.medals.every(level => Number.isInteger(level) && level >= 1 && level <= 15) ||
        !result.furnishings.every(id => typeof id === "string" && /^GD0[1-6]$/.test(id))) {
      throw new Error("MERIT_OWNERSHIP_UNAVAILABLE");
    }
    return { medals: result.medals, furnishings: result.furnishings };
  },
  // The debit, the merit entry and the receipt are one SQL statement. Keep the
  // write path closed until the operator opens it after real-database acceptance.
  commitMerit: process.env.FARM_V2_MERIT_DONATION_ENABLED !== "1" ? undefined : async (actor, command) => {
    if (command.kind === "plantMountain") {
      const { rows } = await pool.query(
        "select farm_v2_merit_record_mountain($1::uuid,$2::int,$3::timestamptz) as result",
        [actor, command.species, new Date().toISOString()]);
      return ((rows[0] as { result?: unknown } | undefined)?.result ?? { status: "missing" }) as never;
    }
    const { rows } = await pool.query(
      "select farm_v2_merit_donate($1::uuid,$2::uuid,$3::int,$4::timestamptz) as result",
      [actor, command.requestId, command.amount, new Date().toISOString()]);
    const receipt = (rows[0] as { result?: Record<string, unknown> } | undefined)?.result;
    if (!receipt || receipt.status !== "committed") return receipt as never;
    if (receipt.requestId !== command.requestId || receipt.coins !== command.amount ||
        receipt.merit !== command.amount || !Number.isSafeInteger(receipt.meritTotal) ||
        (receipt.newRealms !== undefined && (!Array.isArray(receipt.newRealms) ||
          !receipt.newRealms.every(level => Number.isInteger(level) && level >= 1 && level <= 15)))) {
      throw new Error("MERIT_RECEIPT_UNAVAILABLE");
    }
    return { ...receipt, meritGain: receipt.merit, newRealms: receipt.newRealms ?? [] } as never;
  },
});
registerFarmV2RankReadRoutes(router, createFarmV2RankProductionRead(
  () => pool.connect(), async (query, values) => (await pool.query(query, [...values])).rows[0]?.result,
));
const readTerraceBreakMedals=terraceBreakMedalSource((sql,values)=>pool.query(sql,values));
mountFarmTerraceGridQuests(router, readTerraceBreakMedals);
router.get("/farm/v2/terrace/grid/boards", createNativeTerraceBoardsRead(
  ()=>process.env.FARM_V2_TERRACE_NATIVE_BOARDS_ENABLED==="1",()=>process.env.FARM_V2_TERRACE_NATIVE_BOARDS_SHA256,
  (sql,values)=>pool.query(sql,values)));
router.get("/farm/v2/terrace/grid", createFarmTerraceGridRead(
  () => process.env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED === "1",
  (sql, params) => pool.query(sql, params),
));
router.post("/farm/v2/terrace/grid/tap", createFarmTerraceGridWrite("tap",
  () => process.env.FARM_V2_TERRACE_GRID_664_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_MANUAL_PRIMARY_ENABLED === "1",
  createManualTerraceTap({
    authorize: withFarmAuthority,
    authority: () => farmAuthorityContext.getStore(),
    query: (sql, params) => pool.query(sql, params),
  })));
router.get("/farm/v2/terrace/grid/talisman", createNativeTalismanPanel(
  () => process.env.FARM_V2_TERRACE_GRID_664_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_NATIVE_TALISMAN_ENABLED === "1",
  (sql, params) => pool.query(sql, params),
));
for (const operation of ["talisman","damage"] as const) {
  router.post(operation==="damage"?"/farm/v2/terrace/grid/talisman/damage":"/farm/v2/terrace/grid/talisman",
    createFarmTerraceGridWrite(operation,
      () => process.env.FARM_V2_TERRACE_GRID_664_ENABLED === "1" &&
        process.env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED === "1" &&
        process.env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED === "1" &&
        process.env.FARM_V2_TERRACE_NATIVE_TALISMAN_ENABLED === "1",
      createNativeTalisman(operation,{authorize:withFarmAuthority,authority:()=>farmAuthorityContext.getStore(),query:(sql,params)=>pool.query(sql,params)})));
}
router.get(GONGGONG_PANEL_PATH,createNativeGonggongPanel(
 () => farmTerraceGonggongEnabled(process.env),(sql,params)=>pool.query(sql,params)));
router.post("/farm/v2/terrace/grid/gonggong", createFarmTerraceGridWrite("gonggong",
  () => process.env.FARM_V2_TERRACE_GRID_664_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED === "1" &&
    process.env.FARM_V2_TERRACE_NATIVE_GONGGONG_ENABLED === "1",
  createNativeGonggong({authorize: withFarmAuthority,authority: () => farmAuthorityContext.getStore(),query: (sql,params) => pool.query(sql,params)})));
router.post("/farm/v2/terrace/team/join",(req,res,next)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(process.env.FARM_V2_TERRACE_TEAM_DIRECT_JOIN_ENABLED!=="1"){
    res.status(404).json({error:"FARM_TERRACE_TEAM_JOIN_CLOSED"});return;
  }
  const body=req.body;
  if(hasUnexpectedTerraceQuery(req) || !body || Array.isArray(body) ||
     Object.keys(body).length!==1 || !Object.hasOwn(body,"teamId") ||
     typeof body.teamId!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.teamId) ||
     !/^[A-Za-z0-9._:-]{1,120}$/.test(req.header("x-request-id")??"")){
    res.status(400).json({error:"FARM_TERRACE_TEAM_INVALID_INTENT"});return;
  }
  next();
},authorizedRoute(async(req,res)=>{
  const actor=String(res.locals.authenticatedUserId);
  const access=farmAuthorityContext.getStore();
  if(res.locals.authenticatedAppId!=="qiankun-futian" || !access || access.userId!==actor){
    res.status(403).json({error:"FARM_TERRACE_TEAM_IDENTITY_REQUIRED"});return;
  }
  try {
    const {rows}=await pool.query(
      "select farm_v2_terrace.join_direct_friend_team_v1($1::uuid,$2::uuid,$3::text,$4::uuid) as result",
      [actor,access.operationId,req.header("x-request-id"),req.body.teamId]);
    const value=rows.length===1 ? rows[0].result as Record<string,unknown> : undefined;
    if(value?.status==="joined" && typeof value.teamId==="string" &&
       value.teamId===req.body.teamId.toLowerCase() && typeof value.week==="string" &&
       /^\d{4}-\d{2}-\d{2}$/.test(value.week) && Number.isInteger(value.seat) && Number(value.seat)>=1 && Number(value.seat)<=50) {
      res.json({status:"joined",teamId:value.teamId,week:value.week,seat:value.seat});return;
    }
    if(value?.status==="identity_required" || value?.status==="not_eligible"){
      res.status(403).json({error:"FARM_TERRACE_TEAM_REQUIREMENTS_NOT_MET"});return;
    }
    if(["team_full","team_limit","weekly_closed","already_member_or_used"].includes(String(value?.status))){
      res.status(409).json({error:"FARM_TERRACE_TEAM_JOIN_NOT_AVAILABLE",status:value?.status});return;
    }
  } catch { /* The original operation ID is safe to retry; do not expose SQL details. */ }
  res.status(503).json({error:"FARM_TERRACE_TEAM_JOIN_UNCONFIRMED"});
}));
router.post("/farm/v2/terrace/team/create",(req,res,next)=>{
  res.setHeader("Cache-Control","private, no-store");
  if(!guardFarmTerraceOrdinaryCreate(process.env, {
    actor:res.locals.authenticatedUserId,app:res.locals.authenticatedAppId,
  },()=>{})){
    res.status(404).json({error:"FARM_TERRACE_TEAM_CREATE_CLOSED"});return;
  }
  const body=req.body;
  if(hasUnexpectedTerraceQuery(req) || !body || Array.isArray(body) ||
     Object.keys(body).length!==2 || !Object.hasOwn(body,"name") || !Object.hasOwn(body,"badge") ||
     !isTerraceTeamNameTransportSafe(body.name) ||
     !Number.isInteger(body.badge) || body.badge<1 || body.badge>24 ||
     !/^[A-Za-z0-9._:-]{1,120}$/.test(req.header("x-request-id")??"")){
    res.status(400).json({error:"FARM_TERRACE_TEAM_INVALID_INTENT"});return;
  }
  next();
},authorizedRoute(async(req,res)=>{
  const actor=String(res.locals.authenticatedUserId);
  const access=farmAuthorityContext.getStore();
  if(res.locals.authenticatedAppId!=="qiankun-futian" || !access || access.userId!==actor){
    res.status(403).json({error:"FARM_TERRACE_TEAM_IDENTITY_REQUIRED"});return;
  }
  try {
    const {rows}=await pool.query(
      "select farm_v2_terrace.create_ordinary_team_v1($1::uuid,$2::uuid,$3::text,$4::text,$5::smallint) as result",
      [actor,access.operationId,req.header("x-request-id"),req.body.name,req.body.badge]);
    const value=rows.length===1 ? rows[0].result as Record<string,unknown> : undefined;
    if(value?.status==="created" && typeof value.teamId==="string" &&
       /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.teamId) &&
       typeof value.week==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value.week) && value.charged===88){
       res.json({status:"created",teamId:value.teamId,week:value.week,charged:88});return;
    }
    if(value?.status==="identity_required"){res.status(403).json({error:"FARM_TERRACE_TEAM_IDENTITY_REQUIRED"});return;}
    if(["name_unverified","name_taken","team_limit","already_created","weekly_closed","insufficient_farm_coins"].includes(String(value?.status))){
      res.status(409).json({error:"FARM_TERRACE_TEAM_CREATE_NOT_AVAILABLE",status:value?.status});return;
    }
  } catch { /* Recover under the same durable ID; no wallet or SQL details in errors. */ }
  res.status(503).json({error:"FARM_TERRACE_TEAM_CREATE_UNCONFIRMED"});
}));
router.get("/farm/v2/capabilities", async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const actor=res.locals.authenticatedAppId==="qiankun-futian" ? res.locals.authenticatedUserId : undefined;
  const medalReady=await terraceBreakMedalsAvailable(process.env,actor,readTerraceBreakMedals);
  res.json(readFarmV2Capabilities(process.env,actor,medalReady));
});
router.get("/farm/v2/bonuses", async (_req, res) => {
  try {
    const { friends } = await readFarmV2Friends(String(res.locals.launchToken));
    res.json(projectFarmV2BonusSources(friends, String(res.locals.authenticatedUserId)));
  } catch {
    res.status(503).json({ error: "FARM_BONUS_AUTHORITY_UNAVAILABLE" });
  }
});
mountFarmV2ReleasedRosterStatus(router, readReleasedFriendRosterStatus);
router.post("/farm/v2/chaos-crystal/sync", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (!chaosMailOn()) {
    res.status(404).json({ error: "FARM_CHAOS_MAIL_DISABLED" });
    return;
  }
  if (req.body != null && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length !== 0)) {
    res.status(400).json({ error: "INVALID_FARM_CHAOS_CRYSTAL_REQUEST" });
    return;
  }
  try {
    res.json(await farmPlanterRewards.settleChaos(String(res.locals.authenticatedUserId ?? "")));
  } catch (error) {
    if (error instanceof FarmPlanterRewardError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    next(error);
  }
});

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
    const receipt = await transferFarmCoins(
      String(res.locals.authenticatedUserId),
      String(req.header("x-request-id") ?? ""),
      req.body?.direction,
      req.body?.amount,
    );
    if (receipt?.locked === true || receipt?.status === "pending")
      return res.status(503).json({ error: "FARM_TRANSFER_PENDING" });
    if (receipt?.settled === false && receipt?.status === "failed") {
      const error = receipt.reason === "farm_insufficient" ? "FARM_COIN_INSUFFICIENT"
        : receipt.reason === "central_insufficient" ? "INSUFFICIENT_FUNDS"
        : receipt.reason === "balance_limit" ? "FARM_COIN_BALANCE_LIMIT"
        : "FARM_TRANSFER_RECONCILIATION_REQUIRED";
      return res.status(409).json({ error });
    }
    if (typeof receipt?.transferId !== "string" || receipt?.settled === false)
      return res.status(503).json({ error: "FARM_TRANSFER_PENDING" });
    res.json(receipt);
  } catch (error) {
    next(error);
  }
});
router.post("/farm/v2/wallet/transfer/status", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await readFarmTransferStatus(
        String(res.locals.authenticatedUserId),
        String(req.header("x-request-id") ?? req.body?.requestId ?? ""),
      ),
    );
  } catch (error) {
    next(error);
  }
});
router.post("/farm/v2/wallet/transfer/settle", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await settleFarmTransfer(
        String(res.locals.authenticatedUserId),
        String(req.header("x-request-id") ?? req.body?.requestId ?? ""),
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
      await settleFarmV2Farmer({
        userId,
        requestId: "login-settle:" + randomUUID(),
      });
      // Return the committed, post-reconciliation state rather than the
      // pre-reconciliation snapshot.
      const state = await ensureFarmV2PlayerInitialized({ userId });
      res.setHeader("Cache-Control", "no-store");
      res.json({ ...await withCurrentSpiritStatus(state), caveLingyun: computeCaveLingyun(state.player.warehouseState) });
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
router.get(
  "/farm/v2/friends/:targetId/cave",
  authorizedRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const view = await visitFarmV2Cave({
        launchToken: String(res.locals.launchToken),
        targetId: String(req.params.targetId),
      });
    const recurring = recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT);
    let activityRecorded = false;
    // Weekly tasks and daily activity track different rewards.
    try {
      const recorded = await pool.query(
        "select farm_v2_rewards.activity_visit($1,$2) as result",
        [String(res.locals.authenticatedUserId), String(req.params.targetId)],
      );
      activityRecorded = recorded.rows[0]?.result?.status === "ready";
    } catch { console.warn("FARM_ACTIVITY_VISIT_RECORD_FAILED"); }
    const visitId = req.query.taskVisit;
    if (recurring && typeof visitId === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(visitId)) {
      try {
        await pool.query("select farm_v2_rewards.recurring_task_visit($1,$2,$3) as result",
          [String(res.locals.authenticatedUserId), String(req.params.targetId), visitId]);
      } catch { console.warn("FARM_RECURRING_TASK_VISIT_RECORD_FAILED"); }
    }
    const taskEvent = await countFarmTask(String(res.locals.authenticatedUserId),
      String(req.query.taskVisit ?? ""), "visit", [null]);
    res.json({...view, activityRecorded, taskEvent});
  }),
);
const commitMountainWorkshop = canonicalMountainWorkshop(() => pool.connect());
router.post(
  "/farm/v2/workshop",
  authorizedRoute(async (req, res) => {
    if (req.body?.kind === "plantMountain") {
      res.setHeader("Cache-Control", "private, no-store");
      if (process.env.FARM_V2_MOUNTAIN_CANONICAL_WORKSHOP_ENABLED !== "1") {
        res.status(503).json({error:"FARM_MOUNTAIN_PLANT_CLOSED"}); return;
      }
      const result = await commitMountainWorkshop(
        String(res.locals.authenticatedUserId),String(req.header("x-request-id")),req.body);
      if (!result) {res.status(503).json({error:"FARM_MOUNTAIN_UNCONFIRMED"}); return;}
      res.json(result);return;
    }

    const missionId = String(req.body?.missionId ?? "");
    const recurring = recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT);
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
    const result = await mutateFarmV2Workshop({
      userId: String(res.locals.authenticatedUserId),
      requestId: String(req.header("x-request-id")),
      launchToken: String(res.locals.launchToken),
      command: req.body,
    });
    const weekly = req.body?.kind === "feedPet" ? "feed"
      : req.body?.kind === "synthesize" ? "synthesize" : null;
    const taskEvent = weekly
      ? await countFarmTask(String(res.locals.authenticatedUserId), String(req.header("x-request-id")), weekly, [null])
      : undefined;
    res.json(taskEvent ? { ...(result as Record<string, unknown>), taskEvent } : result);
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
    const mail = chaosMailOn();
    if (mail) res.setHeader("Cache-Control", "no-store");
    const result = await ordinaryChaosClaim(mail, userId,
      (actor) => ordinaryChaosMailbox.queue(actor),
      () => claimFarmV2ChaosSeeds({userId, requestId: String(req.header("x-request-id"))}),
    );
    res.status(result.status).json(result.body);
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
    const land = Number.isSafeInteger(input.landId) && input.landId > 0 ? input.landId : null;
    const taskEvent = await countFarmTask(input.userId, input.requestId,
      kind === "BORROW" ? "borrow" : "assist", [land]);
    res.json({ ...(result as Record<string, unknown>), taskEvent });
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
      const taskEvents = [
        await countFarmTask(userId, requestId, "harvest", result.harvested),
        await countFarmTask(userId, requestId, "sow", result.sown),
      ];
      res.json({ ...(await mutationResponse(true, userId, result)), taskEvents });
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
      const taskEvent = await countFarmTask(userId, requestId, "sow", [Number(req.params.landId)]);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        ...(await mutationResponse(req.query.snapshot === "1", userId, result)),
        taskEvent,
      });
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
      const taskEvent = await countFarmTask(userId, requestId, "harvest", [Number(req.params.landId)]);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        ...(await mutationResponse(req.query.snapshot === "1", userId, result)),
        taskEvent,
      });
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
  if (process.env.FARM_V2_TALISMAN_ENABLED !== "1") { res.status(404).json({error:"FARM_TALISMAN_NOT_OPEN"}); return; }
  const item=req.body?.item;
  const landId=req.body?.landId ?? null;
  if ((item !== "farm_protection_1h" && item !== "double_harvest" && item !== "instant_harvest") ||
      (item === "farm_protection_1h" ? landId !== null : !Number.isInteger(landId) || landId < 1 || landId > 6)) {
    res.status(400).json({error:"INVALID_FARM_TALISMAN"}); return;
  }
  const requestId=String(req.header("x-request-id") ?? "").trim();
  if(!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)){res.status(400).json({error:"REQUEST_ID_REQUIRED"});return;}
  const userId=String(res.locals.authenticatedUserId);
  try {
    if (landId !== null && farmAuthorityContext.getStore()) {
      await reconcileFarmV2PaidAccessFromCore({userId,launchToken:String(res.locals.launchToken),requestId:paidRefreshRequestId});
    }
    const result=await useFarmV2Talisman({userId,requestId,item,landId});
    const taskEvent=await countFarmTask(userId,requestId,"talisman",[landId ?? null]);
    res.json({...(result as Record<string, unknown>), taskEvent});
  } catch(error) {
    const cause=error as {message?:string; cause?:{message?:string}};
    const reason=cause.cause?.message ?? cause.message;
    if(reason && ["FARM_TALISMAN_NO_STOCK","LAND_NOT_HARVESTABLE","WORKSHOP_RECOVERY_REQUIRED","REQUEST_ID_ACTION_MISMATCH"].includes(reason)){
      res.status(409).json({error:reason}); return;
    }
    next(error);
  }
},true));

const mysticPotUpgradePermission = "coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.upgrade_mystic_pot(text,text,text)'),'EXECUTE'),false)";
const planterUpgradePermission = "coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.upgrade_planter_pot(text,text,text,text)'),'EXECUTE'),false) AND coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.read_planter_upgrades(text)'),'EXECUTE'),false)";
const planterUpgradeConflicts = ["FARM_MYSTIC_POT_NOT_ELIGIBLE", "FARM_TALISMAN_NO_STOCK", "WORKSHOP_RECOVERY_REQUIRED", "REQUEST_ID_ACTION_MISMATCH", "MUTATION_IN_PROGRESS", "MUTATION_RECOVERY_REQUIRED", "FARM_PLANTER_UPGRADE_USE_NEW_CLIENT"];
router.post("/farm/v2/consumables/planter-upgrade", authorizedRoute(async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const { potId, itemId } = req.body ?? {};
  if (!validFarmMysticPotId(potId) || !validFarmPlanterUpgradeItem(itemId) || Object.keys(req.body ?? {}).length !== 2) {
    res.status(400).json({ error: "INVALID_FARM_MYSTIC_POT_UPGRADE" });
    return;
  }
  const requestId = String(req.header("x-request-id") ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)) {
    res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
    return;
  }
  try {
    const capability = await pool.query("select " + planterUpgradePermission + " as enabled");
    if (capability.rows[0]?.enabled !== true) {
      res.status(404).json({ error: "FARM_MYSTIC_POT_UPGRADE_NOT_OPEN" });
      return;
    }
    res.json(await useFarmV2PlanterUpgrade({ userId: String(res.locals.authenticatedUserId), requestId, potId, itemId }));
  } catch (error) {
    const cause = error as {message?: string; cause?: {message?: string}};
    const reason = cause.cause?.message ?? cause.message;
    if (reason && planterUpgradeConflicts.includes(reason)) {
      res.status(409).json({ error: reason });
      return;
    }
    next(error);
  }
}, true));
router.post("/farm/v2/consumables/mystic-pot", authorizedRoute(async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const potId = req.body?.potId;
  if (!validFarmMysticPotId(potId) || Object.keys(req.body).length !== 1) {
    res.status(400).json({ error: "INVALID_FARM_MYSTIC_POT_UPGRADE" });
    return;
  }
  const requestId = String(req.header("x-request-id") ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)) {
    res.status(400).json({ error: "REQUEST_ID_REQUIRED" });
    return;
  }
  try {
    const capability = await pool.query("select " + mysticPotUpgradePermission + " as enabled");
    if (capability.rows[0]?.enabled !== true) {
      res.status(404).json({ error: "FARM_MYSTIC_POT_UPGRADE_NOT_OPEN" });
      return;
    }
    res.json(await useFarmV2MysticPotUpgrade({ userId: String(res.locals.authenticatedUserId), requestId, potId }));
  } catch (error) {
    const cause = error as {message?: string; cause?: {message?: string}};
    const reason = cause.cause?.message ?? cause.message;
    if (reason && ["FARM_MYSTIC_POT_NOT_ELIGIBLE", "FARM_TALISMAN_NO_STOCK", "WORKSHOP_RECOVERY_REQUIRED", "REQUEST_ID_ACTION_MISMATCH"].includes(reason)) {
      res.status(409).json({ error: reason });
      return;
    }
    next(error);
  }
}, true));

mountFarmV2PlanterVouchers(router, (sql, params) => pool.query(sql, params),
  () => process.env.FARM_V2_CHAOS_MAIL_V2 === "1");

router.get("/farm/v2/consumables", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const result = await readFarmV2Consumables(
      String(res.locals.authenticatedUserId),
      (sql, params) => pool.query(sql, params),
      planterUpgradePermission,
      {
        talismans: process.env.FARM_V2_TALISMAN_ENABLED === "1",
        taskGate: () => recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT),
        chaosMail: process.env.FARM_V2_CHAOS_MAIL_V2 === "1",
      },
    );
    res.status(result.status).json(result.body);
  } catch (error) { next(error); }
});

router.get("/farm/v2/tasks", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (!recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT)) { res.json({ status: "legacy" }); return; }
    const lookup = await pool.query("select farm_v2_rewards.recurring_tasks($1) as result", [String(res.locals.authenticatedUserId)]);
    const data = lookup.rows[0]?.result ?? {status: "not_initialized"};
    res.status(data.status === "unverified_identity" ? 409 : 200).json(data);
  } catch (error) { next(error); }
});
router.get("/farm/v2/tasks/counts", async (_req, res, next) => {
  try {
    const userId = String(res.locals.authenticatedUserId);
    const bounds = periodBounds(Date.now());
    const read = async (from: number, to: number) => {
      const { rows } = await pool.query(
        "select farm_v2_task_event_counts($1::uuid,$2::timestamptz,$3::timestamptz) as result",
        [userId, new Date(from).toISOString(), new Date(to).toISOString()],
      );
      return ((rows[0] as { result?: unknown } | undefined)?.result ?? {}) as Record<string, number>;
    };
    res.setHeader("Cache-Control", "no-store");
    res.json({
      daily: await read(bounds.dayStart, bounds.dayEnd),
      weekly: await read(bounds.weekStart, bounds.weekEnd),
    });
  } catch (error) {
    next(error);
  }
});
router.post("/farm/v2/tasks/claim", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (!recurringTasksOpen(process.env.FARM_V2_TASKS_START_AT)) { res.status(409).json({ status: "legacy" }); return; }
    const {period, taskId, periodKey} = req.body ?? {};
    // Daily rewards use the three activity milestones, not the retired daily catalogue.
    if (period === "daily") { res.status(409).json({ status: "replaced_by_daily_activity" }); return; }
    const parsed = typeof periodKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(periodKey)
      ? new Date(periodKey + "T00:00:00Z") : null;
    if (period !== "weekly" || typeof taskId !== "string" ||
        !/^(plant|harvest|trade|visit|borrow|feed|talisman|synthesize|assist|all)$/.test(taskId) ||
        !parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== periodKey) {
      res.status(400).json({status: "invalid_claim"}); return;
    }
    const lookup = await pool.query("select farm_v2_rewards.recurring_tasks($1,$2,$3,$4::date) as result",
      [String(res.locals.authenticatedUserId), period, taskId, periodKey]);
    res.json(lookup.rows[0]?.result ?? {status: "not_initialized"});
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
