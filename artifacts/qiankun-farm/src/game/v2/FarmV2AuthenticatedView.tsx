import { FarmTerraceTeamBenefits } from "./terrace664/FarmTerraceTeamBenefits";
import { FarmTerrace664 } from "./terrace664/FarmTerrace664";
import {FarmTeamNameApplicationInterior} from "./FarmTeamNameApplicationInterior";
import { buildInboxHref } from "./farmInboxHref";
import {isAndroidFarmClient,useAndroidFarmBack} from "./farmAndroidBack";
import { describeFarmHarvestReceipts } from "./farmHarvestReceiptText";
import "./farmHarvestReceipt.css";
import { resolveFarmSpiritPresence } from "./farmSpiritOverview";
import { isPlanterUpgradeItem, planterUpgradeRules, type PlanterUpgradeItem } from "./planterUpgradeRules";
import { FarmSignInDayBadge } from "./FarmSignInRewardPreview";
import { FarmerArtPanel, CultivationArtPanel } from "./FarmFourApprovedPanels";
import { FARM_V2_QUICK_ACTION_GATES, type FarmV2QuickAction } from "./farmV2QuickActionPlan";
import { FarmTerraceChestBag } from "./FarmTerraceChestBag";
import { FarmInventoryPanel } from "./FarmInventoryPanel";
import { FarmLinlangGallery } from "./FarmLinlangGallery";
import { caveDecorAcquisition, caveDecorArtwork, caveDecorChoices, caveDecorLabel, caveDecorSlotName } from "./caveDecorPlacement";
import { FarmRandomYellowPotVoucherDialog } from "./FarmRandomYellowPotVoucherDialog";
import { treasureBagSlots, type FarmCharmInventory } from "./treasureBagInventory";
import type { FarmTalisman } from "./talismanEffects";
import { farmDoubleHarvestEligibleLandIds } from "./farmDoubleHarvestTarget";
import { warehouseSlots } from "./warehousePanelInventory";
import { FarmFruitShopPanel } from "./FarmFruitShopPanel";
import { FarmTreasureDisplayPanel } from "./FarmTreasureDisplayPanel";
import { friendsRosterViewerMetrics } from "./friendsRosterViewerMetrics";
import { FarmFieldBonusBoard } from "./FarmFieldBonusBoard";
import { FarmHallSceneTour, type FarmHallInteriors, type FarmHallVisit } from "./FarmHallSceneTour";
import { FarmCoinWallet, type FarmWalletDirection } from "./FarmCoinWallet";
import { FarmCoinShortfallNotice, farmWalletShortfallScope } from "./FarmCoinShortfallNotice";
import { FarmFirstPurchaseRewards } from "./FarmFirstPurchaseRewards";
import { FarmNewbieBoost } from "./FarmNewbieBoost";
import { farmV2ErrorMessage } from "./farmV2ErrorMessage";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import type { FarmSeedRecovery } from "./farmV2ApiClient";
import { FarmDailyActivityPanel } from "./FarmDailyActivityPanel";
import { FarmRecurringTasksPanel } from "./FarmRecurringTasksPanel";
import { FarmRewardTasksDialog } from "./FarmRewardTasksDialog";
import type { DailyActivitySnapshot } from "./dailyActivityTypes";
import type { FarmRecurringTaskSnapshot } from "./recurringTaskTypes";
import { farmTaskPeriods,hasDailyTaskReward,hasWeeklyTaskReward,validDailyTaskSnapshot,validWeeklyTaskSnapshot } from "./farmTaskRewardStatus";
import { useTaskSnapshotRead } from "./useTaskSnapshotRead";
import { FarmBackgroundImageWarmup } from "./FarmBackgroundImageWarmup";
import { FarmSceneInteractionLayer } from "./FarmSceneInteractionLayer";
import { workshopState } from "./workshopRuntime";
import { mapServerLands } from "./farmV2SceneAdapter";
import type { FarmV2PublicCave } from "./publicCave";
import { isBorrowableTarget } from "./borrowRuntime";
import { isAssistableTarget } from "./assistRuntime";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { signInRewards } from "../../signInRewards";
import { FarmSignInV21Panel } from "./FarmSignInV21Panel";
import { isClaimableToday } from "./signInClaimableDay";
import { useHeaderOffset } from "./useHeaderOffset";
import { FarmHudLayer } from "./FarmHudLayer";
import { useFarmV2Scene } from "./useFarmV2Scene";
import { CROP_DATA, type Plot } from "../types";
import { FARM_V2_LANDS, type FarmLandId } from "./canonicalLandData";
import { settleChaosSeeds } from "./chaosSeedRuntime";
import { getSeedPack } from "./canonicalEconomyData";

// Informational interiors reuse the approved art. No live authority or write
// transport is supplied until its protected pairing and permissions are verified.
const HeavenInterior=lazy(()=>import("./FarmRankCandidatePanel").then(m=>({default:m.FarmRankCandidatePanel})));
const MeritInterior=lazy(()=>import("./FarmMeritDashboard").then(m=>({default:m.FarmMeritDashboard})));
const MountainInterior=lazy(()=>import("./FarmMountainReadOnly"));
const FriendsReleasedEntry=lazy(()=>import("./FarmFriendsReleasedEntry"));
const hallLoading=(back:()=>void)=><div className="farm-v2-hall-loading">
  <p role="status">開啟介面中…</p>
  <button type="button" onClick={back}>返回外觀</button>
</div>;
const hallInteriors:FarmHallInteriors={
  heaven:back=><Suspense fallback={hallLoading(back)}><HeavenInterior enabled embeddedInDialog assetBase={import.meta.env.BASE_URL} onClose={back}/></Suspense>,
  merit:back=><Suspense fallback={hallLoading(back)}><MeritInterior embeddedInDialog onClose={back}/></Suspense>,
  mountain:back=><Suspense fallback={hallLoading(back)}><MountainInterior onClose={back}/></Suspense>,
};

function seedArt(landId: number) {
  return `${import.meta.env.BASE_URL ?? "/"}images/farm/items/seeds/seed-${landId}.png`;
}

function MaturityCountdown({ end }: { end: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((end - now) / 1000));
  return (
    <p>
      成熟剩餘 {Math.floor(seconds / 3600)} 小時 {Math.floor(seconds / 60) % 60}{" "}
      分 {seconds % 60} 秒
    </p>
  );
}

/**
 * Authenticated Farm V2 integration surface. The platform host supplies a
 * validated launch token; this component never reads credentials from URL,
 * localStorage, or the legacy GameProvider.
 *
 * Intentionally separate from the legacy scene until platform routing is
 * approved. No simulated wallet, entitlement or success messages.
 */
export function FarmV2AuthenticatedView(props: {
  apiBaseUrl: string;
  launchToken: string;
}) {
  useHeaderOffset();
  const {
    data,
    error,
    errorDetails,
    loading,
    busy,
    refresh,
    mutate,
    quickAction,
    connection,
    reauthenticateUrl,
    workshop,
    pendingWorkshop,
    readSeedRecoveries,
    resumeSeedPurchase,
    readFriends,
    readFieldBonusSources,
    readWallet,
    firstPurchaseApi,
    configureFarmerLand, farmerPending, farmerErrors,
    readSignIn,
    readDailyActivity,
    claimDailyActivity,
    inspectDailyActivity,
    readRecurringTasks,
    readCharmInventory,
    upgradePlanterPot,
    redeemRandomYellowPot,
    redeemRandomEarthPot,
    readChaosCrystalCycle,
    useTalisman,
    claimRecurringTask,
    claimSignInToday,
    claimSignInMakeup,
    claimSignInPerfect,
    transferCoins,
    pendingTransfers,
    visitCave,
    friendAction,
    pendingFriends,
  } = useFarmV2Scene(props.apiBaseUrl, props.launchToken);
  const [fruitShopEnabled,setFruitShopEnabled]=useState(false);
  const [treasureDisplayEnabled,setTreasureDisplayEnabled]=useState(false);
  const [meritEnabled, setMeritEnabled] = useState(false);
  const [rankReadEnabled, setRankReadEnabled] = useState(false);
  const canReadHall = data !== null;
  const [teamNameApplication,setTeamNameApplication]=useState(false);
  const [manualGridEnabled,setManualGridEnabled]=useState(false);
  const [teamJoinEnabled,setTeamJoinEnabled]=useState(false);
  const [terraceRandomMatchEnabled,setTerraceRandomMatchEnabled]=useState(false);
  const [terraceNameDeedEnabled,setTerraceNameDeedEnabled]=useState(false);
  const [terraceGonggongEnabled,setTerraceGonggongEnabled]=useState(false);
  const [terraceTalismanEnabled,setTerraceTalismanEnabled]=useState(false);
  const [terraceEventEnabled,setTerraceEventEnabled]=useState(false);
  const [terraceChestEnabled,setTerraceChestEnabled]=useState(false);
  const [terraceAutoHuntEnabled,setTerraceAutoHuntEnabled]=useState(false);
  const [terraceBreakMedalsEnabled,setTerraceBreakMedalsEnabled]=useState(false);
  const [terraceBoardsEnabled,setTerraceBoardsEnabled]=useState(false);
  const [manualGridVersion,setManualGridVersion]=useState(0);
  const [ordinaryTeamCreate, setOrdinaryTeamCreate] = useState(false);
  useEffect(() => {
    let active = true;
    setFruitShopEnabled(false);setTreasureDisplayEnabled(false);
    setMeritEnabled(false);
    setRankReadEnabled(false);
    setOrdinaryTeamCreate(false);
    setManualGridEnabled(false);
    setTeamJoinEnabled(false);
    setTerraceEventEnabled(false);setTerraceTalismanEnabled(false);setTerraceGonggongEnabled(false);
    setTerraceChestEnabled(false);setTerraceBoardsEnabled(false);setTerraceBreakMedalsEnabled(false);setTerraceAutoHuntEnabled(false);setTerraceRandomMatchEnabled(false);setTerraceNameDeedEnabled(false);
    setTeamNameApplication(false);
    if (firstPurchaseApi && canReadHall) void firstPurchaseApi.readHallCapabilities().then(flags => {
      if (active) { setFruitShopEnabled(flags.fruitShop===true);setTreasureDisplayEnabled(flags.treasureDisplay===true);setMeritEnabled(flags.merit === true); setRankReadEnabled(flags.rankRead === true); setOrdinaryTeamCreate(flags.teamCreate === true); setManualGridEnabled(flags.manualGrid === true); setTeamJoinEnabled(flags.teamJoin === true); setTerraceEventEnabled(flags.eventLive === true); setTerraceTalismanEnabled(flags.talismanLive === true);setTerraceGonggongEnabled(flags.gonggongLive===true); setTerraceChestEnabled(flags.chestLive === true);setTerraceBoardsEnabled(flags.boardsLive === true);setTerraceBreakMedalsEnabled(flags.breakMedalsLive === true);setTerraceAutoHuntEnabled(flags.autoHuntLive === true);setTerraceRandomMatchEnabled(flags.randomMatchLive===true);setTerraceNameDeedEnabled(flags.nameDeedLive===true); setTeamNameApplication(flags.teamNameApplication === true); }
    }, () => undefined);
    return () => { active = false; };
  }, [firstPurchaseApi, canReadHall]);
  const meritTransport = meritEnabled ? firstPurchaseApi?.meritTransport : undefined;
  const readMountainState=firstPurchaseApi?.readMountainState;
  const chaosAccess = Boolean(data?.plots.find(plot => plot.id === 5)?.unlocked);
  const ordinaryChaosDelivery = data?.ordinaryChaosDelivery ?? "legacy";
  const chaosPending = ordinaryChaosDelivery === "legacy" && data?.chaos && chaosAccess
    ? settleChaosSeeds({ state: data.chaos, accessActive: true, now: Date.now() }).pending : 0;
  const [walletOpen, setWalletOpen] = useState(false);
  const [seedRecoveries, setSeedRecoveries] = useState<FarmSeedRecovery[]>([]);
  const [checkingSeeds, setCheckingSeeds] = useState(false);
  const [seedRecoveryOpen, setSeedRecoveryOpen] = useState(false);
  const [seedRecoveryNotice, setSeedRecoveryNotice] = useState("");
  const [seedRecoveryPage, setSeedRecoveryPage] = useState(0);
  const seedRecoverySubmitting = useRef(false);
  async function openSeedRecovery() {
    setCultivationOpen(false);
    setSeedRecoveryOpen(true);
    if (checkingSeeds) return;
    setCheckingSeeds(true);
    setSeedRecoveries([]);
    setSeedRecoveryPage(0);
    setSeedRecoveryNotice("");
    try {
      const result = await readSeedRecoveries();
      setSeedRecoveries(result.purchases);
      if (!result.purchases.length) setSeedRecoveryNotice("沒有待接續的買種子交易。");
    } catch (cause) {
      setSeedRecoveryNotice(farmV2ErrorMessage(cause instanceof Error ? cause.message : "FARM_API_UNAVAILABLE"));
    } finally {
      setCheckingSeeds(false);
    }
  }

  const [walletDirection, setWalletDirection] = useState<FarmWalletDirection | undefined>();
  const coinShortfall = farmWalletShortfallScope(error);
  // Radix locks the scroll container it finds, but the game shell also scrolls
  // documentElement on some browsers. Pin both while the art modal is open and
  // restore the exact previous values on close.
  useEffect(() => {
    if (!walletOpen) return;
    const { body, documentElement } = document;
    const previous = { body: body.style.overflow, root: documentElement.style.overflow };
    body.style.overflow = "hidden";
    documentElement.style.overflow = "hidden";
    return () => {
      body.style.overflow = previous.body;
      documentElement.style.overflow = previous.root;
    };
  }, [walletOpen]);
  const [signInOpen, setSignInOpen] = useState(false);
  const [newcomerNoticeOpen, setNewcomerNoticeOpen] = useState(false);
  const [firstRechargeNoticeOpen, setFirstRechargeNoticeOpen] = useState(false);
  const [signInData, setSignInData] = useState<Awaited<ReturnType<typeof readSignIn>> | null>(null);
  const [signInBusy, setSignInBusy] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [visit, setVisit] = useState<{ key: number; scene: FarmV2PublicCave; startInCave: boolean } | null>(null);
  const [friendSelection, setFriendSelection] = useState<"BORROW" | "ASSIST" | null>(null);
  const [friendLand, setFriendLand] = useState(0);
  const [friendNotice, setFriendNotice] = useState("");
  const [friendBusy, setFriendBusy] = useState(false);
  const visitSequence = useRef(0);
  const activeVisitAction = useRef(false);
  const [friendSettled, setFriendSettled] = useState(false);
  const [knownFriends, setKnownFriends] = useState<{ id: string }[]>([]);
  const potInboxButton = useRef<HTMLButtonElement>(null);
  const cultivationInboxButton = useRef<HTMLButtonElement | null>(null);
  const embeddedFarm = typeof window !== "undefined" && window.parent !== window;
  const sharedInboxHref = (() => {
    if (!embeddedFarm || window.location.origin === "null") return undefined;
    try { return window.parent.location.origin === window.location.origin ? buildInboxHref({pathname:window.location.pathname,embedded:true,referrer:document.referrer,origin:window.location.origin}) : undefined; }
    catch { return undefined; }
  })();
  const liveRank = rankReadEnabled ? firstPurchaseApi?.rankTransport : undefined;
  const walletReady = embeddedFarm && data !== null;
  useEffect(() => {
    if (!walletReady) return;
    const open = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== window.location.origin || event.data?.type !== "qiankun-farm-v2:open-coin-wallet") return;
      setWalletDirection(undefined); setWalletOpen(true);
      window.parent.postMessage({type:"qiankun-farm-v2:coin-wallet-opened"},window.location.origin);
    };
    window.addEventListener("message",open);
    window.parent.postMessage({type:"qiankun-farm-v2:wallet-ready"},window.location.origin);
    return () => window.removeEventListener("message",open);
  },[walletReady]);
  useEffect(() => {
    if (!embeddedFarm) return;
    const restore = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent ||
          event.data?.type !== "qiankun-farm-v2:inbox-return-focus") return;
      const inboxTrigger = cultivationInboxButton.current;
      cultivationInboxButton.current = null;
      if (inboxTrigger?.isConnected) inboxTrigger.focus({ preventScroll: true });
      else potInboxButton.current?.focus({ preventScroll: true });
    };
    window.addEventListener("message", restore);
    return () => window.removeEventListener("message", restore);
  }, [embeddedFarm]);


  const [panelTab, setPanelTab] = useState("盆栽");
  const dailyActivityTarget = useRef<HTMLButtonElement>(null);
  const [activityNotice, setActivityNotice] = useState("");
  const {snapshot:taskSnapshot,publish:publishTaskSnapshot,invalidate:invalidateTasks,refresh:readTaskAuthority}=useTaskSnapshotRead<FarmRecurringTaskSnapshot>(readRecurringTasks,validWeeklyTaskSnapshot);
  const {snapshot:dailySnapshot,publish:publishDailyBadge,invalidate:invalidateDaily,refresh:readDailyAuthority,revision:dailyRevision,publishIfCurrent:publishInspection}=useTaskSnapshotRead<DailyActivitySnapshot>(readDailyActivity,validDailyTaskSnapshot);
  const refreshTasks = useCallback(async () => {try{await readTaskAuthority();}catch{/* Unknown never lights. */}},[readTaskAuthority]);
  const refreshDailyBadge = useCallback(async () => {try{await readDailyAuthority();}catch{/* Unknown never lights. */}},[readDailyAuthority]);
  const canReadRecurring = typeof readRecurringTasks === "function";
  const weeklyOpen = taskSnapshot?.weeklyClaimOpen ?? (taskSnapshot?.weeklyLegacy === false);
  const periods=useRef(farmTaskPeriods());
  const previousTaskData=useRef<typeof data>(null);
  const syncRewardTasks=useCallback(()=>{
    const current=farmTaskPeriods();
    if(current.day!==periods.current.day)invalidateDaily();
    if(current.week!==periods.current.week)invalidateTasks();
    periods.current=current;
    if(document.visibilityState!=="visible")return;
    if(canReadRecurring)void refreshTasks();
    if(typeof readDailyActivity==="function")void refreshDailyBadge();
  },[invalidateDaily,invalidateTasks,canReadRecurring,refreshTasks,refreshDailyBadge,readDailyActivity]);
  useEffect(() => {
    if(!data){previousTaskData.current=null;invalidateDaily();invalidateTasks();return;}
    // All confirmed scene refreshes, including automatic farmer settlement,
    // must observe a result newer than a previously started task read.
    if(previousTaskData.current!==data){previousTaskData.current=data;invalidateDaily();invalidateTasks();}
    syncRewardTasks();
  },[data,invalidateDaily,invalidateTasks,syncRewardTasks]);
  useEffect(() => {
    if(!data)return;
    let cutover:number;
    const schedule=()=>{cutover=window.setTimeout(()=>{syncRewardTasks();schedule();},Math.max(1,farmTaskPeriods().nextCutover-Date.now()+25));};
    schedule();
    document.addEventListener("visibilitychange", syncRewardTasks);
    window.addEventListener("focus", syncRewardTasks);
    const timer = window.setInterval(syncRewardTasks, 120_000);
    return () => {
      window.clearTimeout(cutover);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncRewardTasks);
      window.removeEventListener("focus", syncRewardTasks);
    };
  }, [!!data,syncRewardTasks]);
  const dailyBadge=hasDailyTaskReward(dailySnapshot);
  const weeklyBadge=hasWeeklyTaskReward(taskSnapshot);
  const [focusedPetId, setFocusedPetId] = useState<string | null>(null);
  function openPanel(tab: string, petId: string | null = null, upgradeItem?: PlanterUpgradeItem) {
    setUpgradeEntry(upgradeItem);
    setFocusedPetId(petId);
    const destination = tab === "每日任務" || tab === "獎勵任務" || tab === "福田任務" || (tab === "任務" && weeklyOpen) ? "福田任務" : tab;
    setPanelTab(destination);
    if (destination === "福田任務" && canReadRecurring) void refreshTasks();
    setPanelOpen(true);
    const inspection = tab === "福田倉庫" ? "warehouse" : tab === "靈寵" ? "pet" : null;
    if (inspection && inspectDailyActivity) {
      const revision=dailyRevision();
      void inspectDailyActivity(inspection).then(result => {
        if(result.status === "ready"&&!publishInspection(result,revision)){invalidateDaily(false);void refreshDailyBadge();}
        setActivityNotice(result.status === "ready" ? "" : "尚未符合這項活躍任務條件");
      }, () => setActivityNotice("每日活躍紀錄未更新，請重新開啟視窗重試"));
    }
  }
  const [panelOpen, setPanelOpen] = useState(false);
  const [caveBag, setCaveBag] = useState<number | null>(null);
  const [linlangOpen,setLinlangOpen]=useState(false);
  const linlangOpener=useRef<HTMLButtonElement|null>(null);
  const [caveNotice, setCaveNotice] = useState("");
  const [caveSaving, setCaveSaving] = useState(false);
  const caveSubmitting = useRef(false);
  const caveBagOpener = useRef<HTMLButtonElement | null>(null);
  const formationOpener = useRef<HTMLButtonElement | null>(null);
  function closeCaveBag() {
    if (caveSubmitting.current) return;
    const opener = caveBagOpener.current;
    caveBagOpener.current = null;
    setCaveBag(null);
    setCaveNotice("");
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({preventScroll:true}); });
  }
  const [charmInventory, setCharmInventory] = useState<FarmCharmInventory | null | undefined>();
  const [selectedCharm, setSelectedCharm] = useState<{id:FarmTalisman;name:string}|null>(null);
  const [charmBusy, setCharmBusy] = useState(false);
  const [upgradeEntry, setUpgradeEntry] = useState<PlanterUpgradeItem | undefined>();
  const [voucherGrade, setVoucherGrade] = useState<"黃" | "地" | null>(null);
  const [chaosCrystalCycle, setChaosCrystalCycle] = useState<import("./farmV2ApiClient").FarmChaosCrystalCycle | null>();
  const crystalDisplayId = data?.warehouse.workshop?.pots.find(pot => pot.species === 6 && pot.displayed)?.id;
  const crystalDisplayGrade = data?.warehouse.workshop?.pots.find(pot => pot.species === 6 && pot.displayed)?.grade;
  useEffect(() => {
    if (!panelOpen || panelTab !== "盆栽" || !data?.chaosCrystalMail || !readChaosCrystalCycle) {
      setChaosCrystalCycle(undefined);
      return;
    }
    let current = true;
    setChaosCrystalCycle(null);
    void readChaosCrystalCycle().then(value => {
      if (!current || !value || typeof value !== "object") return;
      const row = value as import("./farmV2ApiClient").FarmChaosCrystalCycle;
      if ((row.status !== "ready" && row.status !== "recovery_required") ||
        (row.displayedGrade !== null && !["黃","玄","地","天","仙","神"].includes(row.displayedGrade)) ||
        !Number.isSafeInteger(row.remainingActiveMs) || row.remainingActiveMs < 0 || row.remainingActiveMs > 720*3_600_000)
        return;
      setChaosCrystalCycle({...row, mailDelivery: ["active","paused","delayed","unknown"].includes(row.mailDelivery)
        ? row.mailDelivery : "unknown"});
    }, () => {});
    return () => { current = false; };
  }, [panelOpen, panelTab, data?.chaosCrystalMail, crystalDisplayId, crystalDisplayGrade, readChaosCrystalCycle]);
  const [charmNotice,setCharmNotice] = useState("");
  const charmSubmitting=useRef(false);
  const ownActivePlots = visit ? null : data?.plots;
  useEffect(() => {
    if (!ownActivePlots || !readCharmInventory) return;
    let active = true;
    let sequence = 0;
    const sync = () => {
      if (document.visibilityState !== "visible") return;
      const id = ++sequence;
      void readCharmInventory().then(
        value => { if (active && id === sequence) setCharmInventory(value); },
        () => { if (active && id === sequence) setCharmInventory(prev => prev ?? null); },
      );
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    const timer = window.setInterval(sync, 60_000);
    return () => { active = false; clearInterval(timer); document.removeEventListener("visibilitychange", sync); };
  }, [ownActivePlots, panelOpen, readCharmInventory]);
  const sceneToolsAnchor = useRef<HTMLDivElement>(null);
  const hasOwnScene = Boolean(data && !visit);
  useEffect(() => {
    const anchor = sceneToolsAnchor.current;
    const header = anchor?.querySelector<HTMLElement>(".farm-v2-interaction:not(.embedded) > header");
    if (!anchor || !header) return;
    const measure = () => {
      anchor.style.setProperty("--farm-v2-header-height", `${header.getBoundingClientRect().height}px`);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, [hasOwnScene]);

  useEffect(() => {
    if (window.parent === window) return;
    const notify = (visible: boolean) => window.parent.postMessage({ type: "qiankun-farm-v2:pot-synthesis-open", visible }, window.location.origin);
    notify(panelOpen && panelTab === "盆栽");
    return () => notify(false);
  }, [panelOpen, panelTab]);

  const [notice, setNotice] = useState<string | null>(null);
  const [receiptNotice, setReceiptNotice] = useState<string | null>(null);
  const [selectedLand, setSelectedLand] = useState<number | null>(null);
  const [cultivationOpen, setCultivationOpen] = useState(false);
  const [bonusOpen, setBonusOpen] = useState(false);
  const [hallVisit, setHallVisit] = useState<FarmHallVisit|null>(null);
  const bonusTarget = useRef<HTMLButtonElement>(null);
  const [cultivationPacks, setCultivationPacks] = useState<Partial<Record<number, number>>>({});
  const [farmerOpen, setFarmerOpen] = useState(false);

  const [landFeedback, setLandFeedback] = useState<{
    landId: number;
    kind: "sow" | "harvest" | "purchaseSeeds";
    confirmed: boolean;
  } | null>(null);

  const sceneRoot = useRef<HTMLElement>(null);
  const warehouseButton = useRef<HTMLButtonElement>(null);
  const friendsTarget = useRef<HTMLButtonElement>(null);
  const actionInFlight = useRef(false);
  const flightId = useRef(0);
  const [flights, setFlights] = useState<{
    id: number;
    landId: number;
    kind: "sow" | "harvest";
    confirmed: boolean;
    style: CSSProperties;
  }[]>([]);
  const [quickQuote, setQuickQuote] = useState<NonNullable<NonNullable<Awaited<ReturnType<typeof quickAction>>>["confirmation"]> | null>(null);
  const quickLabels = { harvest: "一鍵收成", sow: "一鍵播種", "harvest-sow": "一鍵收播", smart: "智慧收播" } as const;

  const [ownCaveBack, setOwnCaveBack] = useState<{ close: () => void | false } | null>(null);
  const hallBack = useRef<(() => void | false) | null>(null);
  const androidBack = isAndroidFarmClient();
  useAndroidFarmBack(androidBack, [
    { name: "cave", open: ownCaveBack !== null && visit === null, close: () => ownCaveBack?.close() },
    { name: "panel", open: panelOpen, close: () => setPanelOpen(false) },
    { name: "hall", open: hallVisit !== null, close: () => { if (hallBack.current) return hallBack.current(); setHallVisit(null); return undefined; } },
    { name: "linlang", open: linlangOpen, close: () => setLinlangOpen(false) },
    { name: "caveBag", open: caveBag !== null, close: () => { if (caveSubmitting.current) return false; closeCaveBag(); return undefined; } },
    { name: "cultivation", open: cultivationOpen, close: () => setCultivationOpen(false) },
    { name: "seedRecovery", open: seedRecoveryOpen, close: () => { if (seedRecoverySubmitting.current) return false; setSeedRecoveryOpen(false); return undefined; } },
    { name: "upgrade", open: upgradeEntry !== undefined, close: () => setUpgradeEntry(undefined) },
    { name: "voucher", open: voucherGrade !== null, close: () => setVoucherGrade(null) },
    { name: "charm", open: selectedCharm !== null, close: () => { if (charmSubmitting.current) return false; setSelectedCharm(null); return undefined; } },
    { name: "wallet", open: walletOpen, close: () => { if (busy) return false; setWalletOpen(false); setWalletDirection(undefined); return undefined; } },
    { name: "land", open: selectedLand !== null, close: () => setSelectedLand(null) },
    { name: "friendVisit", open: visit !== null, close: () => { if (activeVisitAction.current) return false; exitFriendAction(); return undefined; } },
    { name: "farmer", open: farmerOpen, close: () => setFarmerOpen(false) },
    { name: "signIn", open: signInOpen, close: () => setSignInOpen(false) },
    { name: "newcomer", open: newcomerNoticeOpen, close: () => setNewcomerNoticeOpen(false) },
    { name: "firstRecharge", open: firstRechargeNoticeOpen, close: () => setFirstRechargeNoticeOpen(false) },
    { name: "bonus", open: bonusOpen, close: () => setBonusOpen(false) },
    { name: "quickQuote", open: quickQuote !== null, close: () => { if (busy) return false; setQuickQuote(null); return undefined; } },
  ]);

  function playLandFlight(kind: "sow" | "harvest", landId: number, target?: { x: number; y: number }, confirmed = false) {
    const field = sceneRoot.current?.querySelector(
      `[data-farm-plot="${landId}"]`,
    );
    const fieldBox = (field?.querySelector(".farm-v2-crop-stage") ?? field)?.getBoundingClientRect();
    const warehouseBox = warehouseButton.current?.getBoundingClientRect();
    const plot = data?.plots.find((p) => p.id + 1 === landId);
    if (!fieldBox || !warehouseBox || !plot) return;
    const from = kind === "sow" ? warehouseBox : fieldBox;
    const to = kind === "sow" ? fieldBox : warehouseBox;
    const flight = {
      id: ++flightId.current, landId, kind, confirmed,
      style: {
        left: from.x + from.width / 2,
        top: kind === "sow" ? from.y + from.height * 0.8 : from.y + from.height / 2,
        "--farm-flight-x": `${(kind === "sow" && target ? target.x : to.x + to.width / 2) - from.x - from.width / 2}px`,
        "--farm-flight-y": `${(kind === "harvest" ? to.y + to.height * 0.8 : target?.y ?? to.y + to.height / 2) - (kind === "sow" ? from.y + from.height * 0.8 : from.y + from.height / 2)}px`,
      } as CSSProperties,
    };
    setFlights(current => [...current, flight]);
  }

  async function runQuick(action: FarmV2QuickAction, approval?: string | null) {
    setNotice(null);
    setReceiptNotice(null);
    const result = await quickAction(action, approval);
    if (!result) return;
    setQuickQuote(result.confirmation);
    setReceiptNotice(describeFarmHarvestReceipts(result.harvestCarry, result.harvested ?? []));
    for (const landId of result.harvested ?? []) playLandFlight("harvest", landId, undefined, true);
    for (const landId of result.sown ?? []) playLandFlight("sow", landId, undefined, true);
  }

  function handlePlotClick(plot: Plot, target?: { x: number; y: number }) {
    const id = plot.id + 1;
    if (plot.unlocked && plot.state === "ready") {
      void execute("harvest", id);
    } else if (
      plot.unlocked &&
      plot.state === "empty" &&
      (data?.seedInventory[plot.cropId] ?? 0) >= plot.maxSeeds
    ) {
      void execute("sow", id, undefined, target);
    } else {
      if (plot.unlocked && plot.state === "empty") {
        setCultivationOpen(true);
        return;
      }
      setSelectedLand(id);
    }
  }

  const signInMessages: Record<string,string> = {
    recovery_required: "尚有未完成交易，請先重試原交易，再領取簽到獎勵",
    not_today: "今日尚未到簽到日期，或今天已完成簽到",
    already_signed: "該日已完成簽到",
    already_claimed: "獎勵已領取",
    no_makeup_credit: "補簽額度不足",
    earlier_day_missing: "請依日期順序補簽",
    not_past_day: "只能補簽今天以前的日期",
    cycle_inactive: "本輪簽到已結束，請重新開啟日曆",
    incomplete: "尚未完成本輪 30 天簽到",
    unverified_identity: "帳號身分尚未完成驗證",
    invalid_inventory: "獎勵庫存資料異常，請聯絡客服",
    FARM_SESSION_NOT_ACTIVE: "登入已失效，請重新登入",
  };
  function signInMessage(error: unknown) {
    const code=error instanceof Error?error.message:String(error);
    return signInMessages[code] ?? "簽到操作未完成，請稍後重試";
  }

  async function openSignIn() {
    setSignInOpen(true);
    setSignInError(null);
    setSignInData(null);
    try { setSignInData(await readSignIn()); }
    catch (error) { setSignInError(signInMessage(error)); }
  }
  async function runSignInAction(action:()=>Promise<{status:string}>) {
    if (signInBusy) return;
    setSignInBusy(true); setSignInError(null);
    try {
      const result=await action();
      if (result.status !== "claimed") {
        // Duplicate claims are not successful new rewards; refresh authoritative state.
        setSignInData(await readSignIn());
        throw new Error(result.status);
      }

      setSignInData(await readSignIn());
    } catch (error) {
      setSignInError(signInMessage(error));
    } finally { setSignInBusy(false); }
  }

  async function refreshManually() {
    setNotice(null);
    const ok = await refresh(undefined, true);
    setNotice(ok ? null : "農田更新失敗，請查看錯誤提示。");
  }

  async function execute(
    operation:
      | "sow"
      | "harvest"
      | "purchaseSeeds"
      | "exchangeCrops"
      | "claimChaos"
      | "configureFarmer"
      | "unlockCoinLand",
    landId: number,
    quantity?: number,
    target?: { x: number; y: number },
  ) {
    if (actionInFlight.current || busy) return;
    actionInFlight.current = true;
    setNotice(null);
    setReceiptNotice(null);
    const showFeedback =
      operation === "sow" ||
      operation === "harvest" ||
      operation === "purchaseSeeds";
    setLandFeedback(
      showFeedback ? { landId, kind: operation, confirmed: false } : null,
    );
    setFlights(current => current.filter(flight => flight.confirmed));
    if (operation === "sow" || operation === "harvest") {
      setSelectedLand(null);
      playLandFlight(operation, landId, target);
    }
    let ok = false;
    let harvestReceipt: string | null = null;
    try {
      ok = operation === "harvest"
        ? await mutate(operation, landId, quantity, receipt => {harvestReceipt = receipt;})
        : await mutate(operation, landId, quantity);
    } catch {
      // A rejected transport is an unknown result, never a confirmed rollback.
      // The API retains its original request key; only remove visual feedback.
      ok = false;
    } finally {
      actionInFlight.current = false;
      setFlights(current => current.flatMap(flight => flight.confirmed ? [flight] : ok ? [{ ...flight, confirmed: true }] : []));
    }
    setLandFeedback(
      ok && showFeedback ? { landId, kind: operation, confirmed: true } : null,
    );
    if (ok) setReceiptNotice(harvestReceipt);
    else setNotice("操作未確認，請檢查錯誤並重新讀取。");
  }

  useEffect(() => {
    if (connection !== "failed") return;
    const timer = window.setTimeout(() => {
      (window.top ?? window).location.replace(new URL("/", window.location.origin).href);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [connection]);

  if (connection === "recovering")
    return <section role="status">正在重新連接乾坤福田……</section>;
  if (connection === "failed")
    return <section role="alert">福田暫時無法連線，即將返回御策羅盤</section>;

  if (loading && !data)
    return <section role="status">正在讀取正式農田資料…</section>;
  if (!data)
    return (
      <section
        role="alert"
        style={{
          minHeight: "100vh",
          background: "#0b1020",
          color: "#f8fafc",
          fontFamily: "system-ui, sans-serif",
          fontSize: 20,
          lineHeight: 1.6,
          padding: 24,
        }}
      >
        <p>無法取得正式農田資料，已停止所有操作。</p>
        {error && <p role="alert">{farmV2ErrorMessage(error)}</p>}
        {pendingWorkshop.map((command, index) => (
          <button
            key={index}
            disabled={busy || loading}
            onClick={() => void workshop(command)}
          >
            重試未確認交易（沿用原冪等鍵）
          </button>
        ))}
        {reauthenticateUrl && <a href={reauthenticateUrl}>重新登入御策羅盤</a>}
        <button
          type="button"
          onClick={() => {
            void refresh(undefined, true);
          }}
        >
          重新讀取
        </button>
      </section>
    );

  const friendRetries = pendingFriends.map((p, i) => (
    <button
      key={i}
      disabled={busy || loading}
      onClick={() => void friendAction(p.targetId, p.kind, p.landId)}
    >
      查核／重試原好友交易：{p.kind}・第{p.landId}田
    </button>
  ));
  function exitFriendAction() {
    ++visitSequence.current;
    setVisit(null);
    setFriendSelection(null);
    setFriendNotice("");
    setFriendSettled(false);
    setPanelOpen(true);
  }
  const caveOptions = data && caveBag !== null ? caveDecorChoices(data.warehouse, caveBag, import.meta.env.BASE_URL) : [];
  if (visit?.startInCave) {
    return <section className="farm-v2-authenticated-view" aria-label="好友洞府">
      <FarmSceneInteractionLayer key={visit.key} plots={mapServerLands(visit.scene.lands)}
        state={visit.scene} ownerLabel="好友洞府" readOnly startInCave busy={false}
        onReturnHome={() => { ++visitSequence.current; setVisit(null); }} />
    </section>;
  }

  const friendActionPanel = visit && friendSelection ? (() => {
    const { scene, key } = visit;
    const friendPlots = mapServerLands(scene.lands);
    const taskLabel = friendSelection === "BORROW" ? "借運" : "協助收成";
    const canActOn = friendSelection === "BORROW" ? isBorrowableTarget : isAssistableTarget;
    const eligible = FARM_V2_LANDS.filter(land => {
      const plot = friendPlots[land.id - 1];
      return plot?.unlocked && plot.growthEndTime !== null && canActOn({
        landId: land.id, currentQuantity: plot.plantCount, maturesAt: plot.growthEndTime,
      }, Date.now());
    });
    return <Dialog open onOpenChange={open => {
      if (!open && !activeVisitAction.current) exitFriendAction();
    }}>
      <DialogContent className="farm-v2-operation-dialog farm-v2-friend-operation">
        <DialogTitle>{taskLabel}</DialogTitle>
        <DialogDescription>{friendSelection === "BORROW"
          ? "第 2 至第 5 田成熟滿 1 小時後才可借運，並須符合好友與保護限制。"
          : "可協助收成第 2 至第 5 田已成熟的作物，作物會存入好友的倉庫。"}</DialogDescription>
        {!friendSettled && (eligible.length ? <>
          <label>選擇農田 <select value={friendLand || ""} disabled={friendBusy}
            onChange={event => setFriendLand(Number(event.target.value))}>
            <option value="">請選擇</option>
            {eligible.map(land => <option key={land.id} value={land.id}>{land.landName}</option>)}
          </select></label>
          <button type="button" disabled={busy || loading || friendBusy || !eligible.some(land => land.id === friendLand)}
            onClick={async () => {
              if (activeVisitAction.current || !eligible.some(land => land.id === friendLand)) return;
              activeVisitAction.current = true;
              setFriendBusy(true);
              try {
                const ok = await friendAction(scene.ownerId, friendSelection, friendLand);
                if (visitSequence.current !== key) return;
                if (ok) {
                  setFriendSettled(true);
                  setFriendNotice(taskLabel + "成功。");
                  if (canReadRecurring) void refreshTasks();
                } else setFriendNotice("這次未完成；可能已收成、受保護或達到當日限制。");
                try {
                  const next = await visitCave(scene.ownerId, false);
                  if (next.ownerId === scene.ownerId && next.readOnly === true) {
                    mapServerLands(next.lands);
                    setVisit(old => old?.key === key ? { ...old, scene: next } : old);
                  }
                } catch { /* Keep the result and the return button available. */ }
              } finally { activeVisitAction.current = false; setFriendBusy(false); }
            }}>確認{taskLabel}</button>
        </> : <p role="status">目前沒有符合{taskLabel}條件的農田。</p>)}
        {friendNotice && <p role="status">{friendNotice}</p>}
        {error && !friendSettled && <p role="alert">{farmV2ErrorMessage(error)}</p>}
        <button type="button" disabled={friendBusy} onClick={exitFriendAction}>返回好友清單</button>
      </DialogContent>
    </Dialog>;
  })() : null;
  return (
    <section
      ref={sceneRoot}
      className="farm-v2-authenticated-view"
      aria-label="乾坤福田正式農田"
      style={{ maxWidth: 1200, margin: "0 auto" }}
    >
      {friendActionPanel}
      <Dialog open={signInOpen} onOpenChange={setSignInOpen}>
        <DialogContent className={`farm-v2-signin-dialog [&>button.absolute]:hidden ${signInData?.progress?.rewardSnapshot && signInData.progress.perfect ? "farm-v2-signin-live" : ""}`} style={{ background: "transparent", color: "#f8f1df", border: "none", padding: 0, gap: 0, top: "50%", fontFamily: '"Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif', width: "min(1536px, calc(100vw - 16px), calc((100dvh - 64px) * 1.5))", maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100dvh - 16px)", overflow: "hidden", lineHeight: 1.6 }}>
          <DialogTitle className="sr-only">30 日簽到</DialogTitle>
          {signInData?.progress?.rewardSnapshot && signInData.progress.perfect ? (
            <FarmSignInV21Panel snapshot={signInData} busy={signInBusy}
              onToday={() => void runSignInAction(claimSignInToday)}
              onMakeup={(day) => void runSignInAction(() => claimSignInMakeup(day))}
              onPerfect={() => void runSignInAction(claimSignInPerfect)}
              onClose={() => setSignInOpen(false)} />
          ) : <>
          <div className="farm-v2-signin-art" style={{position:"relative",width:"100%",margin:"0 auto"}}>
            <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/30-day-signin-panel.png`} alt="30 日簽到正式美術，點選當日格子簽到或補簽" style={{display:"block",width:"100%",height:"auto"}} />
            <p className="sr-only">原簽與補簽合計完成 30 日即可領取全勤獎勵。</p>
            {signInData && <>
              <output className="farm-v2-makeup-credits" aria-label="剩餘補簽次數" aria-live="polite">{signInData.makeupCreditsAvailable ?? 0}</output>
              <button type="button" aria-label="簽到" title={signInData.todayClaimable?"領取今日簽到":"今日已簽到或尚未開放"}
                disabled={signInBusy||!signInData.todayClaimable}
                onClick={()=>void runSignInAction(claimSignInToday)}
                style={{position:"absolute",left:"58%",top:"83%",width:"19%",height:"13%",background:"transparent",border:0,cursor:signInData.todayClaimable?"pointer":"default"}} />
              <button type="button" aria-label="補簽" title={signInData.makeupClaimable?"補簽下一個漏簽日期":"目前無法補簽"}
                disabled={signInBusy||!signInData.makeupClaimable||signInData.nextMakeupDay==null||signInData.nextMakeupRewardSupported===false}
                onClick={()=>void runSignInAction(()=>claimSignInMakeup(signInData.nextMakeupDay!))}
                style={{position:"absolute",left:"78%",top:"83%",width:"20%",height:"13%",background:"transparent",border:0,cursor:signInData.makeupClaimable?"pointer":"default"}} />
            </>}
            {signInData && signInRewards.map((reward,i)=>{
              const day=i+1;
              const signed=signInData.signedDays?.includes(day)??false;
              const makeup=signInData.makeupDays?.includes(day)??false;
              const today=isClaimableToday(signInData, day);
              const canMakeup=day===signInData.nextMakeupDay && signInData.makeupClaimable && signInData.nextMakeupRewardSupported!==false;
              const active=!signInBusy && !signed && (today||canMakeup);
              const milestone=day===15||day===30;
              const column=i%6,row=Math.floor(i/6);
              return <button type="button" key={day}
                aria-label={`第${day}天：${makeup?"已補簽":signed?"已簽到":today?"領取今日簽到":canMakeup?"補簽":"尚未可領取"}，獎勵 ${reward}`}
                title={`第${day}天・${reward}`}
                disabled={!active}
                onClick={()=>void runSignInAction(today?claimSignInToday:()=>claimSignInMakeup(day))}
                style={{position:"absolute",left:`${6.84+column*11.39}%`,top:`${13.87+row*13.96}%`,width:"9.77%",height:"11.33%",border:active?"2px solid #ffe17b":milestone?"1px solid #f0b34a":"none",borderRadius:6,background:active?"#ffd25b22":"transparent",cursor:active?"pointer":"default",padding:0}}>
                {(signed || makeup) && <FarmSignInDayBadge makeup={makeup} decorative />}
              </button>;
            })}
          </div>
          <button type="button" aria-label="關閉簽到" onClick={()=>setSignInOpen(false)}
            style={{position:"absolute",left:"92.8%",top:"1.5%",width:"5.9%",height:"8.8%",background:"transparent",border:0,cursor:"pointer",padding:0}} />
          {signInData && <button type="button"
            aria-label={signInData.pendingPerfectCycle != null && signInData.pendingPerfectCycle !== signInData.cycleNumber
              ? "補領上一輪全勤獎勵" : signInData.perfectAttendanceClaimed ? "本輪全勤已領取" : "領取全勤獎勵"}
            disabled={signInBusy||!signInData.perfectAttendanceReady}
            onClick={()=>void runSignInAction(claimSignInPerfect)}
            style={{position:"absolute",left:"74.5%",top:"41%",width:"23.1%",height:"37%",background:"transparent",border:0,cursor:signInData.perfectAttendanceReady?"pointer":"default",padding:0}} />}
          </>}
          {signInError && <p role="alert">{signInError}</p>}
          {!signInData && !signInError && <p>正在讀取簽到資料…</p>}
        </DialogContent>
      </Dialog>
      <Dialog open={newcomerNoticeOpen} onOpenChange={setNewcomerNoticeOpen}>
        <DialogContent className="farm-v2-newcomer-dialog [&>button.absolute]:hidden" style={{background:"transparent",border:"none",boxShadow:"none",color:"#f8f1df",maxHeight:"calc(100dvh - 32px)",overflow:"visible",top:"50%",padding:0,width:"min(680px,96vw)",maxWidth:"96vw"}}>
          <DialogTitle className="sr-only">新手 7 日六倍</DialogTitle>
          <FarmNewbieBoost firstFarmEnteredAt={data.firstFarmEnteredAt} onClose={() => setNewcomerNoticeOpen(false)} />
        </DialogContent>
      </Dialog>
      <Dialog open={firstRechargeNoticeOpen} onOpenChange={setFirstRechargeNoticeOpen}>
        <DialogContent className="farm-v2-first-purchase-dialog [&>button.absolute]:hidden" style={{background:"transparent",border:"none",boxShadow:"none",color:"#f8f1df",top:"50%",padding:0,gap:0,overflow:"hidden",maxHeight:"calc(100dvh - 16px)",width:"min(1100px, calc(100vw - 16px), calc((100dvh - 64px) * 2))",maxWidth:"calc(100vw - 16px)"}}>
          <DialogTitle className="sr-only">首儲獎勵</DialogTitle>
          <button type="button" aria-label="關閉首儲獎勵" onClick={()=>setFirstRechargeNoticeOpen(false)}
            style={{position:"absolute",right:6,top:6,width:"clamp(30px,4vw,46px)",height:"clamp(30px,4vw,46px)",borderRadius:"50%",background:"#c62828",color:"#fff",border:"2px solid #ffe3e3",fontSize:"clamp(16px,2.2vw,26px)",fontWeight:900,lineHeight:1,padding:0,cursor:"pointer",zIndex:5,display:"grid",placeItems:"center",boxShadow:"0 4px 14px rgba(0,0,0,.6)"}}>✕</button>
          {firstPurchaseApi && <FarmFirstPurchaseRewards api={firstPurchaseApi} />}
        </DialogContent>
      </Dialog>
      <Dialog open={walletOpen} onOpenChange={(open) => {
        if (!open) setWalletDirection(undefined);
        setWalletOpen(open);
      }}>
        <DialogContent className="farm-v2-wallet-dialog [&>button.absolute]:hidden" style={{ background: "transparent", color: "#f8f1df", border: "none", padding: 0, gap: 0, top: "50%", fontFamily: '"Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif', width: "min(1536px, calc(100vw - 16px), calc((100dvh - 112px) * 1.5))", maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100dvh - 16px)", overflow: "hidden", lineHeight: 1.6 }}>
          <DialogTitle className="sr-only">福田金幣錢包</DialogTitle>
          <FarmCoinWallet
            initialDirection={walletDirection}
            read={readWallet}
            transfer={async (direction, amount) => {
              const result = await transferCoins(direction, amount);
              // The platform Header renders the central coin balance on the
              // server, so it has to re-render after a transfer.
              window.parent.postMessage({ type: "qiankun-farm-v2:wallet-updated" }, window.location.origin);
              return result;
            }}
            pending={pendingTransfers}
            busy={busy}
            onClose={() => { setWalletOpen(false); setWalletDirection(undefined); }}
          />
        </DialogContent>
      </Dialog>
      {flights.map(flight => (
        <span
          aria-hidden="true"
          key={flight.id + ":" + flight.confirmed}
          className={"farm-v2-flight " + (flight.confirmed ? "confirmed" : "pending")}
          style={flight.style}
          onAnimationEnd={(event) => { if (event.animationName === "farm-v2-fly-confirmed" && flight.confirmed) setFlights(current => current.filter(item => item.id !== flight.id)); }}
        >
          {flight.kind === "sow"
            ? <img src={seedArt(flight.landId)} alt="" width={36} height={36} style={{ objectFit: "contain" }} />
            : <img src={`${import.meta.env.BASE_URL}images/plants/${flight.landId}-0.webp`} alt="" width={36} height={36} style={{ objectFit: "contain" }} />}
        </span>
      ))}
      <div className="farm-v2-scene-tools-anchor" ref={sceneToolsAnchor}>
      <FarmBackgroundImageWarmup blocked={busy || loading} />
      <FarmSceneInteractionLayer
        onCaveBackChange={androidBack ? setOwnCaveBack : undefined}
        onExpansionOpen={(entry,source) => setHallVisit({entry,source})}
        onFarmerOpen={() => setFarmerOpen(true)}
        onCultivationOpen={() => setCultivationOpen(true)}
        onBonusOpen={() => setBonusOpen(true)} bonusTargetRef={bonusTarget}
        warehouseTargetRef={warehouseButton} friendsTargetRef={friendsTarget}
        plots={data.plots}
        activeTalismans={charmInventory?.activeEffects}
        caveLingyun={data.caveLingyun ?? null}
        onLinlangOpen={anchor=>{linlangOpener.current=anchor;setLinlangOpen(true);}}
        ownCaveDecor={{
          label: slot => caveDecorLabel(data.warehouse, slot),
          artwork: slot => caveDecorArtwork(data.warehouse, slot, import.meta.env.BASE_URL),
          acquisition: slot => caveDecorAcquisition(data.warehouse, slot),
          choose: (slot, anchor) => {
            if (busy || !data.caveLingyun?.slots.some(s => s.slot === slot && s.unlocked)) return;
            caveBagOpener.current = anchor;
            setPanelOpen(false);
            setCaveNotice("");
            setCaveBag(slot);
          },
          canRemove: slot => slot <= 5 && workshopState(data.warehouse).decor.some(d => d.slot === slot),
          remove: slot => {
            if (busy || caveSubmitting.current || slot > 5) return;
            const current = workshopState(data.warehouse).decor.find(d => d.slot === slot);
            if (current) void workshop({kind:"placeDecor", decorId:current.id, slot:null});
          },
        }}
        state={{
          pots: workshopState(data.warehouse).pots.filter((p) => p.displayed),
          decor: workshopState(data.warehouse).decor,
          activeFormation:
            workshopState(data.warehouse).activeFormation ?? null,
          activeFormationExpiresAt:
            workshopState(data.warehouse).formations?.find(
              (f) => f.id === workshopState(data.warehouse).activeFormation,
            )?.expiresAt ?? null,
          pets: resolveFarmSpiritPresence(data.pets, data.spiritOverview),
          farmer: data.farmer,
        }}
        ownerLabel="我的福田"
        busy={busy || loading}
        onRefresh={() => {
          void refreshManually();
        }}
        onLandSelect={(id) => {
              setSelectedLand(id);
        }}
        pendingLandAction={
          landFeedback &&
          !landFeedback.confirmed &&
          landFeedback.kind !== "purchaseSeeds"
            ? landFeedback
            : undefined
        }
        onPlotClick={handlePlotClick}
        onPetSelect={(petId) => openPanel("靈寵", petId)}
        onSection={openPanel}
        onFormationOpen={anchor => {
          formationOpener.current = anchor;
          openPanel("護陣");
        }}
      />
      <FarmHudLayer sceneRef={sceneToolsAnchor}>
      <div className="farm-v2-corner-tools" aria-label="福田右上角工具" >
        <button type="button" className="farm-v2-coin-launcher" aria-label="金幣轉換：中央與福田金幣轉入回存" title="金幣轉換" disabled={busy||loading} onClick={()=>{setWalletDirection(undefined);setWalletOpen(true);}}><img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/coin-conversion-icon.webp`} alt="金幣轉換" /><span className="farm-tool-caption" aria-hidden="true">金幣轉換</span></button>
        <button type="button" className="farm-v2-bag-launcher" aria-label="開啟乾坤寶囊" title="乾坤寶囊" disabled={busy||loading} onClick={()=>openPanel("乾坤寶囊")}><img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/qiankun-bag.webp`} alt="乾坤寶囊" /><span className="farm-tool-caption" aria-hidden="true">乾坤寶囊</span></button>
        <button type="button" className="farm-v2-signin-launcher" aria-label="開啟30日簽到" title="30日簽到" disabled={busy||loading} onClick={()=>void openSignIn()}><img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/30-day-signin-icon.png`} alt="30日簽到" /><span className="farm-tool-caption" aria-hidden="true">30日簽到</span></button>
        <button type="button" className="farm-v2-newcomer-launcher" aria-label="查看新手六倍公告" title="新手六倍" onClick={()=>setNewcomerNoticeOpen(true)}><img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/newcomer-6x-icon.png`} alt="新手六倍" /><span className="farm-tool-caption" aria-hidden="true">新手6倍</span></button>
        <button type="button" className="farm-v2-first-recharge-launcher" aria-label="查看首儲獎勵公告" title="首儲獎勵" onClick={()=>setFirstRechargeNoticeOpen(true)}><img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/first-recharge-icon.png`} alt="首儲獎勵" /><span className="farm-tool-caption" aria-hidden="true">首儲獎勵</span></button>
        <button ref={dailyActivityTarget} type="button" className="farm-v2-daily-activity-launcher" aria-haspopup="dialog"
          aria-label="福田任務" title="福田任務" disabled={busy||loading} onClick={()=>openPanel("福田任務")}>
          <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/reward-tasks-icon.webp`} alt="" draggable={false} />
          <span className="farm-tool-caption farm-task-launcher-caption" aria-hidden="true">福田任務</span>
          {(dailyBadge || weeklyBadge) && <span className="farm-recurring-dot" role="img" aria-label="有任務獎勵可領取" />}
        </button>
      </div>
      </FarmHudLayer>
      </div>
      {friendRetries}
      {hallVisit && <FarmHallSceneTour key={hallVisit.entry} visit={hallVisit}
        terraceDoorLabel="進入仙緣梯田"
        mountainDataConnected={!!readMountainState}
        interiors={{...hallInteriors,
          ...(readMountainState ? {mountain: back=><Suspense fallback={hallLoading(back)}><MountainInterior onClose={back} readState={readMountainState} planting={firstPurchaseApi?.mountainPlant} onCommitted={()=>void refresh(undefined,true)}/></Suspense>} : {}),
          ...((teamNameApplication || manualGridEnabled || terraceRandomMatchEnabled || terraceNameDeedEnabled || terraceChestEnabled || fruitShopEnabled || treasureDisplayEnabled) && firstPurchaseApi ? {terrace: back =>
            <FarmTerrace664 key={manualGridVersion} manualOnly mapEnabled={manualGridEnabled}
              transport={firstPurchaseApi.terraceManualGrid} assetBase={import.meta.env.BASE_URL}
              onReturn={back} eventEnabled={terraceEventEnabled} boardsEnabled={terraceBoardsEnabled}
              breakMedalsEnabled={terraceBreakMedalsEnabled} gonggongEnabled={terraceGonggongEnabled}
              talismanEnabled={terraceTalismanEnabled} joinEnabled={teamJoinEnabled}
              autoHuntApi={terraceAutoHuntEnabled?firstPurchaseApi.terraceAutoHunt:undefined}
              onAutoPurchase={()=>void refresh(undefined,true)}
              teamApplication={teamNameApplication ? <FarmTeamNameApplicationInterior api={firstPurchaseApi.terraceTeamNameApplication}
                createApi={ordinaryTeamCreate?firstPurchaseApi.terraceTeamCreate:undefined}
                onCreated={()=>{setManualGridVersion(v=>v+1);void refresh(undefined,true);}}/> : undefined}
              randomMatchPanel={terraceRandomMatchEnabled ? <FarmTerraceTeamBenefits api={firstPurchaseApi.terraceTeamBenefits}
                randomEnabled deedEnabled={false} onCommitted={()=>{setManualGridVersion(v=>v+1);void refresh(undefined,true);}}/> : undefined}
              nameDeedPanel={terraceNameDeedEnabled ? <FarmTerraceTeamBenefits api={firstPurchaseApi.terraceTeamBenefits}
                randomEnabled={false} deedEnabled onCommitted={()=>{setManualGridVersion(v=>v+1);void refresh(undefined,true);}}/> : undefined}
              chestPanel={terraceChestEnabled ? <FarmTerraceChestBag transport={firstPurchaseApi.terraceChestTransport}
                assetBase={import.meta.env.BASE_URL} artwork onCommitted={()=>void refresh(undefined,true)}/> : undefined}
              fruitShop={fruitShopEnabled ? map=><FarmFruitShopPanel embedded transport={firstPurchaseApi.terraceFruitShopTransport} onClose={map}/> : undefined}
              treasureDisplay={treasureDisplayEnabled ? map=><FarmTreasureDisplayPanel embedded transport={firstPurchaseApi.terraceTreasureTransport} onClose={map}/> : undefined}/>
          } : {}),
          ...(meritTransport ? {merit: (back: () => void) => <Suspense fallback={hallLoading(back)}><MeritInterior embeddedInDialog onClose={back} transport={meritTransport} {...(liveRank ? {rankTransport:liveRank} : {})} onDonationCommitted={()=>{
        // The verified receipt has settled. Reload canonical Farm assets (including the HUD wallet read)
        // and reuse the shell's same-origin wallet refresh message; never repeat the donation.
        void refresh();
        if(window.parent!==window)window.parent.postMessage({type:"qiankun-farm-v2:wallet-updated"},window.location.origin);
      }}/></Suspense>} : {}), ...(liveRank ? {heaven: (back: () => void) => <Suspense fallback={hallLoading(back)}><HeavenInterior enabled embeddedInDialog assetBase={import.meta.env.BASE_URL} transport={liveRank} sharedInboxHref={sharedInboxHref} onClose={back}/></Suspense>} : {})}} backRef={androidBack ? hallBack : undefined} onReturn={()=>setHallVisit(null)} />}
      {bonusOpen && <FarmFieldBonusBoard open={bonusOpen} onOpenChange={setBonusOpen} warehouse={data.warehouse}
        plots={data.plots} firstEntered={data.firstFarmEnteredAt} spiritOverview={data.spiritOverview}
        activeTalismans={charmInventory?.activeEffects} fieldBonusSources={data.fieldBonusSources}
        harvestCarryOverview={data.harvestCarryOverview}
        readBonusSources={readFieldBonusSources} onReturnFocus={() => bonusTarget.current?.focus({preventScroll:true})} />}
      {panelOpen && panelTab === "福田倉庫" && <FarmInventoryPanel kind="warehouse" {...warehouseSlots(data.warehouse, import.meta.env.BASE_URL)} onClose={() => setPanelOpen(false)} />}
      {panelOpen && panelTab === "乾坤寶囊" && <FarmInventoryPanel kind="treasure-bag" {...treasureBagSlots(data.warehouse, import.meta.env.BASE_URL, charmInventory)}
        chestTab={terraceChestEnabled && firstPurchaseApi && <FarmTerraceChestBag transport={firstPurchaseApi.terraceChestTransport} assetBase={import.meta.env.BASE_URL} artwork onCommitted={()=>void refresh(undefined,true)}/>}
        onClose={() => setPanelOpen(false)}
        canUse={item => item.id==="random_yellow_pot" ? typeof redeemRandomYellowPot === "function"
          : item.id==="random_earth_pot" ? typeof redeemRandomEarthPot === "function"
          : isPlanterUpgradeItem(item.id) ? true : charmInventory?.usable===true && ["farm_protection_1h","instant_harvest","double_harvest"].includes(item.id)}
        onUse={item => {
          setPanelOpen(false);
          if (item.id==="random_yellow_pot" || item.id==="random_earth_pot") {
            setVoucherGrade(item.id==="random_earth_pot" ? "地" : "黃");
          } else if (isPlanterUpgradeItem(item.id)) {
            openPanel("盆栽", null, item.id);
          } else {
            setCharmNotice("");setSelectedCharm({id:item.id as FarmTalisman,name:item.name});
          }
        }} />}
      {linlangOpen && <FarmLinlangGallery warehouse={data.warehouse} open={linlangOpen} onOpenChange={setLinlangOpen}
        onRestoreFocus={()=>linlangOpener.current?.focus({preventScroll:true})} />}
      {caveBag !== null && <FarmInventoryPanel key={caveBag} kind="treasure-bag" items={caveOptions.map(choice => choice.item)}
        unavailable={false} onClose={closeCaveBag}
        placement={{
          label: `選擇陳設品｜${caveDecorSlotName(caveBag)}`,
          empty: caveBag === 6 ? "還沒有可放置的限定陳設品" : "寶囊沒有適合這一位的陳設品",
          pending: caveSaving,
          notice: caveNotice,
        }}
        canUse={item => !busy && !caveSubmitting.current && caveOptions.some(choice => choice.item.id === item.id)}
        onUse={async item => {
          if (busy || caveSubmitting.current || !data.caveLingyun?.slots.some(slot => slot.slot === caveBag && slot.unlocked)) return;
          const choice = caveOptions.find(candidate => candidate.item.id === item.id);
          if (!choice) return;
          caveSubmitting.current = true;
          setCaveSaving(true);
          setCaveNotice("");
          let saved = false;
          try {
            saved = await workshop(choice.command);
          } catch { /* Keep the selected slot open so the same operation can be retried. */ }
          finally {
            caveSubmitting.current = false;
            setCaveSaving(false);
          }
          if (saved) closeCaveBag();
          else setCaveNotice("暫時無法確認保存，請重試同一件陳設品。");
        }} />}
      {voucherGrade && <FarmRandomYellowPotVoucherDialog key={voucherGrade} grade={voucherGrade}
        onClose={() => setVoucherGrade(null)}
        onRedeem={voucherGrade === "地" ? redeemRandomEarthPot : redeemRandomYellowPot}
        onRefresh={async () => {
          const refreshed = await refresh();
          setCharmInventory(await readCharmInventory());
          if (!refreshed) throw new Error("FARM_VOUCHER_REFRESH_FAILED");
        }} />}
      <Dialog open={!!selectedCharm} onOpenChange={isOpen => {if(!isOpen && !charmSubmitting.current)setSelectedCharm(null);}}>
        {selectedCharm && <DialogContent className="farm-v2-operation-dialog farm-v2-item-dialog" aria-describedby={undefined}>
          <DialogTitle className="farm-v2-item-dialog__title">{selectedCharm.name}</DialogTitle>
          <div className="farm-v2-item-dialog__hero">
            <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/items/${selectedCharm.id==="farm_protection_1h"?"farm-protection-1h":selectedCharm.id==="instant_harvest"?"instant-harvest":"double-harvest"}.webp`} alt="" draggable={false} />
          </div>
          <p className="farm-v2-item-dialog__held">目前持有：{charmInventory?.[selectedCharm.id] ?? 0} 張</p>
          <p>{selectedCharm.id==="farm_protection_1h" ? "使用 1 張，六田防借運 1 小時。尚未到期時再用，時間會累加。"
            : selectedCharm.id==="instant_harvest" ? "使用 1 張，作用於六田所有仍在生長的作物，以使用當下的剩餘時間為準。剩餘 4 小時內（含）立即收成入庫；超過 4 小時縮短 4 小時。已成熟或空田不受影響。"
            : "使用 1 張，同時作用於第一至第五田中現有作物、且尚未套用雙倍符的田。每田下次成功收成多入庫一份原始產量，不影響成熟時間；第六田不適用。"}</p>
          {selectedCharm.id==="double_harvest" && <p>本次作用田：{farmDoubleHarvestEligibleLandIds(data.plots,charmInventory?.activeEffects?.doubleLandIds)
            .map(id=>data.plots.find(plot=>plot.id===id-1)?.name ?? ("第 " + id + " 田")).join("、") || "目前沒有可套用的新作物"}</p>}
          {charmNotice && <p role="alert">{charmNotice}</p>}
          <button type="button" disabled={charmBusy ||
            (selectedCharm.id==="instant_harvest" && !data.plots.some(plot=>plot.unlocked && plot.plantCount>0 && plot.state==="growing")) ||
            (selectedCharm.id==="double_harvest" && farmDoubleHarvestEligibleLandIds(data.plots,charmInventory?.activeEffects?.doubleLandIds).length===0)}
            onClick={async()=>{
              if(charmSubmitting.current)return;
              charmSubmitting.current=true;setCharmBusy(true);setCharmNotice("");
              try {
                const result=await useTalisman(selectedCharm.id,null);
                if(!result.successful)throw new Error("FARM_TALISMAN_NOT_CONFIRMED");
                setSelectedCharm(null);
                if(selectedCharm.id==="instant_harvest") {
                    const harvested=result.harvestedLandIds?.length ?? 0;
                    const accelerated=result.acceleratedLandIds?.length ?? 0;
                    const receipt=describeFarmHarvestReceipts(result.harvestCarry,result.harvestedLandIds??[]);
                    const details=[
                      harvested ? `已收成 ${harvested} 田，共 ${result.creditedQuantity ?? 0} 株入庫` : "",
                      receipt ?? "",
                      accelerated ? `${accelerated} 田縮短 4 小時` : "",
                    ].filter(Boolean);
                    const message = details.length ? details.join("；")+"。" : "靈田瞬收符已生效。";
                    if (receipt) {
                      setNotice(null);
                      setReceiptNotice(message);
                    } else setNotice(message);
                  } else setNotice(selectedCharm.id === "double_harvest" ? "雙倍符已生效，下次成功收成時套用。" : "全田保護已生效。");
                await refreshTasks();
                await refresh();
              } catch(error) {
                const code=error instanceof Error?error.message:"";
                setCharmNotice(code==="FARM_TALISMAN_NO_STOCK"?"沒有可用的符咒。":
                  (code==="FARM_TALISMAN_LAND_ALREADY_ARMED" || code==="FARM_TALISMAN_NO_ELIGIBLE_LANDS")?"目前沒有可套用的新作物，未扣除道具。":
                  code==="FARM_TALISMAN_REFRESH_REQUIRED"?"請重新整理福田後再使用，未扣除道具。":
                  code==="WORKSHOP_RECOVERY_REQUIRED"?"仍有操作待結算，未扣除道具。":code==="LAND_NOT_HARVESTABLE"?"目前沒有可套用的作物，未扣除道具。":"暫時無法確認使用結果。重試同一操作不會重複扣除。");
              } finally {charmSubmitting.current=false;setCharmBusy(false);}
            }}>使用 1 張{selectedCharm.id==="instant_harvest" ? selectedCharm.name : ""}</button>
        </DialogContent>}
      </Dialog>
      <FarmRewardTasksDialog open={panelOpen && panelTab === "福田任務"} onOpenChange={setPanelOpen} onFriends={() => openPanel("好友")}
        onCloseAutoFocus={event => { event.preventDefault(); dailyActivityTarget.current?.focus({preventScroll:true}); }}>
        <FarmDailyActivityPanel board controlledSnapshot={dailySnapshot} read={readDailyAuthority} claim={claimDailyActivity} onReward={refresh} onSnapshot={publishDailyBadge} onInvalidate={invalidateDaily} />
        <FarmRecurringTasksPanel board snapshot={taskSnapshot} claim={claimRecurringTask} onSnapshot={publishTaskSnapshot}
          onRefresh={() => void refreshTasks()} onInvalidate={invalidateTasks} onReward={refresh} />
      </FarmRewardTasksDialog>
      {panelOpen&&panelTab==="好友"&&firstPurchaseApi&&<Suspense fallback={<p role="status">開啟仙緣閣中…</p>}>
        <FriendsReleasedEntry rankTransport={liveRank} viewerMetrics={friendsRosterViewerMetrics(data.warehouse,data.fieldBonusSources,Date.now())} load={firstPurchaseApi.readFriends} loadStatus={firstPurchaseApi.readFriendsStatus} visit={firstPurchaseApi.visitCave} batch={firstPurchaseApi.releasedFriendBatch} refreshAssets={()=>refresh(undefined,true)}
          onClose={()=>{setPanelOpen(false);requestAnimationFrame(()=>friendsTarget.current?.focus({preventScroll:true}));}}/>
      </Suspense>}
      <Dialog open={panelOpen && !["福田倉庫", "乾坤寶囊", "福田任務","好友"].includes(panelTab)} onOpenChange={open => {
        if (!open) ++visitSequence.current;
        setPanelOpen(open);
      }}>
        <DialogContent
          className={panelTab === "靈寵" ? "farm-v2-operation-dialog farm-v2-pet-dialog farm-four-dialog" : panelTab === "護陣" ? "farm-v2-operation-dialog farm-formation-dialog" : "farm-v2-operation-dialog"}
          aria-describedby={undefined}
          onCloseAutoFocus={event => {
            const anchor = formationOpener.current;
            formationOpener.current = null;
            if (anchor?.isConnected) {
              event.preventDefault();
              anchor.focus({preventScroll:true});
            }
          }}
        >
          <DialogTitle className={panelTab === "靈寵" || panelTab === "護陣" ? "sr-only" : undefined}>{panelTab}</DialogTitle>
          {panelTab === "盆栽" && embeddedFarm && <button type="button" ref={potInboxButton}
            className="farm-v2-pot-inbox-trigger" aria-label="站內信" title="站內信"
            onClick={() => window.parent.postMessage({ type: "qiankun-farm-v2:open-inbox" }, window.location.origin)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m4 7 8 6 8-6" />
            </svg>
          </button>}
            <FarmWorkshopPanel
              key={focusedPetId ?? panelTab}
              tab={panelTab}
              petId={focusedPetId}
              onTabChange={openPanel}
              initialFriends={knownFriends}
              readFriends={async () => {
                const result = await readFriends();
                setKnownFriends(result.friends);
                return result;
              }}
              visitFriend={async (id, destination) => {
                const key = ++visitSequence.current;
                const view = await visitCave(id, destination === "cave");
                if (view.ownerId !== id || view.readOnly !== true) throw new Error("INVALID_FARM_VISIT");
                mapServerLands(view.lands);
                if (visitSequence.current !== key) return;
                setPanelOpen(false);
                setFriendLand(0);
                setFriendNotice("");
                setFriendSettled(false);
                setFriendSelection(destination === "cave" ? null : destination);
                setVisit({ key, scene: view, startInCave: destination === "cave" });
                if (destination === "cave") {
                  if (canReadRecurring) void refreshTasks();
                  void refreshDailyBadge();
                }
              }}
              readWallet={readWallet}
              warehouse={data.warehouse}
              missions={data.missions}
              weeklyOnly={panelTab === "任務"}
              pets={data.pets}
              busy={busy || loading}
              transact={workshop}
              refreshPotInventory={refresh}
              chaosCrystalCycle={panelTab === "盆栽" && data.chaosCrystalMail ? (chaosCrystalCycle ?? null) : undefined}
              planterUpgrade={panelTab==="盆栽" ? {
                initialItem:upgradeEntry,inventory:charmInventory,
                submit:async (item,potId) => {
                  if (charmInventory?.planterUpgradeUsable!==true) throw new Error("FARM_MYSTIC_POT_UPGRADE_NOT_OPEN");
                  const result=await upgradePlanterPot(item,potId);
                  if (!result.successful || result.potId!==potId ||
                      result.toGrade!==planterUpgradeRules[item].to)
                    throw new Error("FARM_MYSTIC_POT_UPGRADE_NOT_CONFIRMED");
                  const [confirmed]=await Promise.all([refresh(),readCharmInventory().then(setCharmInventory,()=>{})]);
                  if (!confirmed) throw new Error("FARM_MYSTIC_POT_UPGRADE_NOT_CONFIRMED");
                },
              } : undefined}
              spiritOverview={data.spiritOverview}
            />
        </DialogContent>
      </Dialog>

      {activityNotice && <p role="alert">{activityNotice}</p>}
      {pendingWorkshop.length > 0 && <section className="farm-v2-recovery-status" aria-label="交易查核">
        {pendingWorkshop.map((command, index) => (
          <button key={index} type="button" disabled={busy || loading} onClick={() => void workshop(command)}>
            重試未確認交易
          </button>
        ))}
      </section>}
      <FarmerArtPanel open={farmerOpen} close={() => setFarmerOpen(false)} busy={busy || loading}
        plots={data.plots} entitled={Boolean(data.farmer?.entitled)}
        enabled={id => Boolean(data.farmer?.enabledByLand[id as FarmLandId])}
        pending={id => farmerPending?.has(id as FarmLandId) ?? false}
        failed={id => farmerErrors?.[id as FarmLandId] ?? false}
        configure={(id, enabled) => { void configureFarmerLand(id as FarmLandId, enabled); }} />
      <CultivationArtPanel open={cultivationOpen} close={() => setCultivationOpen(false)} busy={busy || loading}
        plots={data.plots} chaosPending={chaosPending} ordinaryChaosDelivery={ordinaryChaosDelivery}
        farmerReceipt={data.farmerHarvestNotice}
        claimChaos={() => { if (ordinaryChaosDelivery === "legacy") void execute("claimChaos", 6); }}
        openChaosInbox={embeddedFarm ? trigger => {
          cultivationInboxButton.current = trigger;
          window.parent.postMessage({type:"qiankun-farm-v2:open-inbox"}, window.location.origin);
        } : undefined}
        count={plot => data.seedInventory[plot.cropId] ?? 0}
        quantity={id => cultivationPacks[id] ?? 1}
        setQuantity={(id, n) => setCultivationPacks(current => ({ ...current, [id]: n }))}
        buy={(id, n) => { void execute("purchaseSeeds", id, n); }}
        sow={id => { void execute("sow", id); }}
        manage={id => { setCultivationOpen(false); setSelectedLand(id); }}
        quick={action => { setCultivationOpen(false); void runQuick(action); }} labels={quickLabels} onSeedRecovery={() => void openSeedRecovery()} />

      <Dialog open={seedRecoveryOpen} onOpenChange={value => { if (!seedRecoverySubmitting.current) setSeedRecoveryOpen(value); }}>
        <DialogContent className="farm-v2-operation-dialog farm-seed-recovery-dialog" aria-describedby={undefined}>
          <DialogTitle>查核未完成買種子</DialogTitle>
          {checkingSeeds && <p role="status">正在查核原訂單…</p>}
          {seedRecoveryNotice && <p role="status">{seedRecoveryNotice}</p>}
          {seedRecoveries.length > 0 && (
            <section aria-label="未完成的買種子">
              <p>接續時會沿用原訂單，先查核原扣款，不會另建訂單。</p>
              {seedRecoveries.slice(seedRecoveryPage * 3, seedRecoveryPage * 3 + 3).map(original => (
                <button key={original.requestId} type="button" disabled={busy || loading || checkingSeeds} onClick={async () => {
                  if (seedRecoverySubmitting.current) return;
                  seedRecoverySubmitting.current = true;
                  setCheckingSeeds(true);
                  setSeedRecoveryNotice("");
                  try {
                    if (await resumeSeedPurchase(original)) {
                      const remaining = seedRecoveries.filter(row => row.requestId !== original.requestId);
                      setSeedRecoveries(remaining);
                      setSeedRecoveryPage(Math.min(seedRecoveryPage, Math.max(0, Math.ceil(remaining.length / 3) - 1)));
                      setSeedRecoveryNotice("原買種子交易已接續完成。");
                    } else {
                      setSeedRecoveryNotice("尚未確認原交易結算，可以重試原訂單。");
                    }
                  } catch (cause) {
                    setSeedRecoveryNotice(farmV2ErrorMessage(cause instanceof Error ? cause.message : "FARM_API_UNAVAILABLE"));
                  } finally {
                    seedRecoverySubmitting.current = false;
                    setCheckingSeeds(false);
                  }
                }}>接續第 {original.landId} 田原訂單（{original.packs} 包）</button>
              ))}
              {seedRecoveries.length > 3 && <nav aria-label="原訂單分頁">
                <button type="button" disabled={seedRecoveryPage === 0 || checkingSeeds} onClick={() => setSeedRecoveryPage(page => page - 1)}>上一頁</button>
                <span> 第 {seedRecoveryPage + 1} 頁／共 {Math.ceil(seedRecoveries.length / 3)} 頁 </span>
                <button type="button" disabled={(seedRecoveryPage + 1) * 3 >= seedRecoveries.length || checkingSeeds} onClick={() => setSeedRecoveryPage(page => page + 1)}>下一頁</button>
              </nav>}
            </section>
          )}
        </DialogContent>
      </Dialog>
      {error && !coinShortfall && <p role="alert">{farmV2ErrorMessage(error)}</p>}
      {coinShortfall && <FarmCoinShortfallNotice key={coinShortfall} scope={coinShortfall} details={errorDetails} read={readWallet} busy={busy || loading}
        onConvert={(direction) => { setWalletDirection(direction); setWalletOpen(true); }} />}
      {notice && <p role="status">{notice}</p>}
      {receiptNotice &&
        <section className="farm-v2-harvest-carry" aria-label="收成明細">
          <div role="status" aria-atomic="true" className="farm-v2-harvest-carry__content">
            <strong>收成明細</strong>
            <ul>{receiptNotice.split("；").map((line, index) => <li key={index}>{line}</li>)}</ul>
          </div>
          <button type="button" aria-label="關閉收成明細" onClick={() => setReceiptNotice(null)}>×</button>
        </section>}
      <Dialog open={quickQuote !== null} onOpenChange={open => { if (!open && !busy) setQuickQuote(null); }}>
        <DialogContent className="farm-v2-operation-dialog" aria-describedby={undefined}>
          <DialogTitle>智慧收播補種</DialogTitle>
          {quickQuote && <>
            <ul>{quickQuote.purchases.map(item => (
              <li key={item.landId}>第 {item.landId} 田：{item.packs} 包，共 {item.cost} 福田金幣</li>
            ))}</ul>
            <button type="button" disabled={busy} onClick={() => void runQuick("smart", quickQuote.quote)}>購買並播種</button>
            <button type="button" disabled={busy} onClick={() => void runQuick("smart", null)}>只播現有種子</button>
          </>}
        </DialogContent>
      </Dialog>
      <Dialog
        open={selectedLand !== null && quickQuote === null}
        onOpenChange={(open) => {
          if (!open) setSelectedLand(null);
        }}
      >
        <DialogContent
          className="farm-v2-operation-dialog farm-v2-field-dialog"
          aria-describedby={undefined}
        >
          <div className="farm-v2-field-eyebrow" aria-hidden="true">福田 · 單田詳情</div>
          {data.plots
            .filter((plot) => selectedLand === plot.id + 1)
            .map((plot) => {
              const seeds = data.seedInventory[plot.cropId] ?? 0;
              const crops = data.cropInventory[plot.cropId] ?? 0;
              const canSow =
                plot.unlocked &&
                plot.state === "empty" &&
                seeds >= plot.maxSeeds;
              const canHarvest = plot.unlocked && plot.state === "ready";
              const exchangeUnit = CROP_DATA[plot.cropId].sellQty;
              const canExchange = plot.unlocked && crops >= exchangeUnit;
              const seedPack = getSeedPack((plot.id + 1) as FarmLandId);
              const canPurchase = plot.unlocked && seedPack.purchasable;
              return (
                <article key={plot.id} className="farm-v2-field-card">
                  <header className="farm-v2-field-heading">
                    <img src={seedArt(plot.id + 1)} alt="" width={48} height={48} />
                    <div>
                      <DialogTitle>{FARM_V2_LANDS.find(land => land.id === plot.id + 1)?.landName ?? plot.name}</DialogTitle>
                      <span className="farm-v2-field-state">{!plot.unlocked ? "尚未解鎖" : plot.state === "ready" ? "已成熟" : plot.state === "growing" ? "生長中" : "待播種"}</span>
                    </div>
                  </header>
                  {!plot.unlocked && (plot.id === 1 || plot.id === 2) && (
                    <>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          loading ||
                          (plot.id === 2 && !data.plots[1]?.unlocked)
                        }
                        onClick={() => {
                          void execute("unlockCoinLand", plot.id + 1);
                        }}
                      >
                        解鎖田地（{plot.id === 1 ? 88 : 888} 金幣）
                      </button>
                      {plot.id === 2 && !data.plots[1]?.unlocked && (
                        <p>請先解鎖第 2 田。</p>
                      )}
                    </>
                  )}
                  {landFeedback?.landId === plot.id + 1 && (
                    <div role="status" className="farm-v2-land-feedback">
                      {landFeedback.confirmed &&
                        landFeedback.kind !== "purchaseSeeds" && (
                          <span
                            aria-hidden="true"
                            className={`farm-v2-land-effect farm-v2-land-effect--${landFeedback.kind}`}
                          >
                            {landFeedback.kind === "sow" ? "🌱" : "🌾"}
                          </span>
                        )}
                      {landFeedback.confirmed
                        ? {
                            sow: "播種完成",
                            harvest: "收成已入庫",
                            purchaseSeeds: "種子已入庫",
                          }[landFeedback.kind]
                        : {
                            sow: "播種確認中…",
                            harvest: "收成確認中…",
                            purchaseSeeds: "購買種子確認中…",
                          }[landFeedback.kind]}
                    </div>
                  )}
                  <dl className="farm-v2-field-metrics">
                    <div><dt>持有種子</dt><dd>{seeds}</dd></div>
                    <div><dt>整批所需</dt><dd>{plot.maxSeeds}</dd></div>
                    <div><dt>倉庫作物</dt><dd>{crops}</dd></div>
                  </dl>
                  {plot.unlocked &&
                    plot.state === "growing" &&
                    plot.growthEndTime && (
                      <MaturityCountdown end={plot.growthEndTime} />
                    )}
                  {plot.unlocked && plot.state === "empty" && <button type="button" disabled={busy || loading || !canSow} onClick={() => void execute("sow", plot.id + 1)}>整批播種</button>}
                  {canHarvest && <button type="button" disabled={busy || loading} onClick={() => void execute("harvest", plot.id + 1)}>收成入庫</button>}
                  {plot.unlocked && plot.state === "empty" && seeds < plot.maxSeeds && (
                    <p>還差 {plot.maxSeeds - seeds} 顆種子才能整批播種。</p>
                  )}
                  {canPurchase && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => {
                        setSelectedLand(null);
                        setCultivationOpen(true);
                      }}
                    >
                      購買種子
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || loading || !canExchange}
                    onClick={() => {
                      void execute("exchangeCrops", plot.id + 1, exchangeUnit);
                    }}
                  >
                    兌換 {exchangeUnit} 株作物
                  </button>
                </article>
              );
            })}
          {(Object.keys(quickLabels) as FarmV2QuickAction[]).some(action =>
            data.plots.some(plot => plot.id + 1 === FARM_V2_QUICK_ACTION_GATES[action] && plot.unlocked)
          ) && (
            <details className="farm-v2-field-shortcuts">
              <summary>全田快捷操作</summary>
              <div>
                {(Object.keys(quickLabels) as FarmV2QuickAction[]).filter(action =>
                  data.plots.some(plot => plot.id + 1 === FARM_V2_QUICK_ACTION_GATES[action] && plot.unlocked)
                ).map(action => <button key={action} type="button" disabled={busy} onClick={() => {
                  setSelectedLand(null);
                  void runQuick(action);
                }}>{quickLabels[action]}</button>)}
              </div>
            </details>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

