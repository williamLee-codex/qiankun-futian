import {readFarmHarvestCarryOverview,type FarmHarvestCarryOverview} from "./farmHarvestCarryOverview";
import { resolveFarmOrdinaryChaosDelivery, type FarmOrdinaryChaosFeature, type FarmOrdinaryChaosDelivery } from "./farmOrdinaryChaosDelivery";
import { parseFarmSpiritOverview, type FarmSpiritOverview } from "./farmSpiritOverview";
import { describeFarmHarvestReceipts } from "./farmHarvestReceiptText";
import type { FarmLandId } from "./canonicalLandData";
import type { FarmV2QuickAction } from "./farmV2QuickActionPlan";
import type { FarmSeedRecovery } from "./farmV2ApiClient";
import { workshopState, type WorkshopCommand, type WorkshopWarehouse } from "./workshopRuntime";
import { resolveCaveLingyunSnapshot, type CaveLingyunSnapshot } from "./caveLingyunSnapshot";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFarmV2Api, FarmV2ApiError, synthesisMaterialShortages, type SynthesisMaterialShortage } from "./farmV2ApiClient";
import { resolveFarmV2MutationSnapshot } from "./farmV2MutationSnapshot";
import { mapServerLands, mapServerWarehouse } from "./farmV2SceneAdapter";
import type { Plot, CropInventory } from "../types";

type Snapshot = {
  harvestCarryOverview?:unknown;
  farmerHarvestCarry?:unknown;
  fieldBonusSources?: unknown;
  features?: { localCoins?: boolean; chaosCrystalMail?: boolean } & FarmOrdinaryChaosFeature;
  caveLingyun?: unknown;
  spiritOverview?: unknown;
  player: {
    userId?: string;
    firstFarmEnteredAt?: string | null;
    missionState?: import("./missionRuntime").MissionState;
    petState?: {
      owned: string[];
      activePetId: string | null;
      activeUntil: number | null;
    };
    farmerState?: import("./farmerRuntime").FarmerState;
    chaosSeedState?: import("./chaosSeedRuntime").ChaosSeedState | null;
    warehouseState: {
      seeds: Record<string, number>;
      crops: Record<string, number>;
    };
  };
  lands: Parameters<typeof mapServerLands>[0];
};

type SceneData = {
  harvestCarryOverview?:FarmHarvestCarryOverview|null;
  farmerHarvestNotice?:string|null;
  fieldBonusSources?: unknown;
  caveLingyun: CaveLingyunSnapshot | null;
  spiritOverview?: FarmSpiritOverview | null;
  localCoins?: boolean;
  ordinaryChaosDelivery?: FarmOrdinaryChaosDelivery;
  chaosCrystalMail?: boolean;
  firstFarmEnteredAt?: number | null;
  warehouse: WorkshopWarehouse;
  missions?: import("./missionRuntime").MissionState;
  pets?: {
    owned: string[];
    activePetId: string | null;
    activeUntil: number | null;
  };
  farmer?: import("./farmerRuntime").FarmerState;
  chaos?: import("./chaosSeedRuntime").ChaosSeedState | null;
  plots: Plot[];
  seedInventory: CropInventory;
  cropInventory: CropInventory;
};

function displayedPotSignature(warehouse: WorkshopWarehouse) {
  return JSON.stringify(workshopState(warehouse).pots
    .filter((pot) => pot.displayed)
    .map((pot) => [pot.species, pot.grade])
    .sort((a, b) => Number(a[0]) - Number(b[0])));
}

/**
 * Authenticated server-driven farm state.
 * This hook never reads prototype saves and never invents a successful mutation.
 */
export function useFarmV2Scene(baseUrl: string, launchToken: string | null) {
  const api = useMemo(
    () => (launchToken ? createFarmV2Api({ baseUrl, launchToken }) : null),
    [baseUrl, launchToken],
  );
  const [reauthenticateUrl, setReauthenticateUrl] = useState<string | null>(
    null,
  );
  const [data, setData] = useState<SceneData | null>(null);
  const latestFarmerReceipt = useRef<{api: typeof api; owner: string; summary: string} | null>(null);
  const [failure, setError] = useState<string | FarmV2ApiError | null>(null);
  const error = failure instanceof FarmV2ApiError ? failure.code : failure;
  const errorDetails = failure instanceof FarmV2ApiError ? failure.details : undefined;
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pendingWorkshop, setPendingWorkshop] = useState<WorkshopCommand[]>([]);
  const [pendingFriends, setPendingFriends] = useState<
    { targetId: string; kind: "BORROW" | "ASSIST"; landId: number }[]
  >([]);
  const farmerRequests = useRef(new Set<FarmLandId>());
  const [farmerPending, setFarmerPending] = useState<ReadonlySet<FarmLandId>>(() => new Set());
  const [farmerErrors, setFarmerErrors] = useState<Partial<Record<FarmLandId, boolean>>>({});
  const configureFarmerLand = useCallback(async (id: FarmLandId, enabled: boolean) => {
    if (!api || farmerRequests.current.has(id)) return;
    farmerRequests.current.add(id);
    setFarmerPending(new Set(farmerRequests.current));
    setFarmerErrors(current => ({...current, [id]: false}));
    try {
      const result = await api.configureFarmer(id, enabled);
      const confirmed = result?.farmer?.enabledByLand?.[id];
      if (confirmed !== enabled) throw new Error("FARMER_PREFERENCE_NOT_CONFIRMED");
      setData(current => current?.farmer ? {
        ...current,
        farmer: { ...current.farmer, enabledByLand: { ...current.farmer.enabledByLand, [id]: confirmed } },
      } : current);
    } catch {
      setFarmerErrors(current => ({...current, [id]: true}));
    } finally {
      farmerRequests.current.delete(id);
      setFarmerPending(new Set(farmerRequests.current));
    }
  }, [api]);
  const mutationInFlight = useRef(false);
  const readSequence = useRef(0);
  const [connection, setConnection] = useState<"normal" | "recovering" | "failed">("normal");
  const recovery = useRef<ReturnType<NonNullable<typeof api>["recoverState"]> | null>(null);
  const recoveryFailed = useRef(false);

  const refresh = useCallback(
    async (mutationResult?: unknown, refreshPaid = false) => {
      const sequence = ++readSequence.current;
      if (!launchToken) {
        setData(null);
        setError("FARM_V2_LAUNCH_TOKEN_REQUIRED");
        setLoading(false);
        return false;
      }
      setLoading(true);
      let recoveringThisRead = false;
      try {
        let directRead = false;
        const snapshot = await resolveFarmV2MutationSnapshot<Snapshot>(
          mutationResult,
          () => {
            directRead = true;
            return api!.readState({ refreshPaid }).catch((cause: unknown) => {
              const code = cause instanceof Error ? cause.message : "";
              const disconnected = ["FARM_SESSION_NOT_ACTIVE", "AUTH_REQUIRED", "FARM_SESSION_AUTHORITY_UNAVAILABLE",
                "FARM_V2_REQUEST_FAILED", "FARM_V2_STATE_FAILED"].includes(code) ||
                cause instanceof TypeError || (cause instanceof Error && ["TimeoutError", "AbortError"].includes(cause.name));
              if (!disconnected || !api?.recoverState || recoveryFailed.current || sequence !== readSequence.current) throw cause;
              recoveringThisRead = true;
              setConnection("recovering");
              if (!recovery.current) recovery.current = api.recoverState().catch(error => {
                recoveryFailed.current = true;
                throw error;
              }).finally(() => { recovery.current = null; });
              return recovery.current;
            });
          },
        );
        const nextData = {
          harvestCarryOverview:readFarmHarvestCarryOverview(snapshot.harvestCarryOverview),
          farmerHarvestNotice:describeFarmHarvestReceipts(snapshot.farmerHarvestCarry,[1,2,3,4,5,6]),
          fieldBonusSources: snapshot.fieldBonusSources,
          warehouse: snapshot.player.warehouseState as WorkshopWarehouse,
          localCoins: snapshot.features?.localCoins,
          firstFarmEnteredAt: snapshot.player.firstFarmEnteredAt
            ? Date.parse(snapshot.player.firstFarmEnteredAt)
            : null,
          missions: snapshot.player.missionState,
          pets: snapshot.player.petState,
          farmer: snapshot.player.farmerState,
          chaos: snapshot.player.chaosSeedState,
          plots: mapServerLands(snapshot.lands),
          ...mapServerWarehouse(snapshot.player.warehouseState),
        };
        if (sequence !== readSequence.current) return false;
        const owner = snapshot.player.userId;
        const previousReceipt = latestFarmerReceipt.current;
        if (previousReceipt && (previousReceipt.api !== api || previousReceipt.owner !== owner)) {
          latestFarmerReceipt.current = null;
        }
        if (typeof owner === "string" && owner && nextData.farmerHarvestNotice) {
          latestFarmerReceipt.current = {api, owner, summary: nextData.farmerHarvestNotice};
        }
        const savedReceipt = latestFarmerReceipt.current;
        const retainedReceipt = savedReceipt && savedReceipt.api === api && owner === savedReceipt.owner ? savedReceipt.summary : null;
        setData((current) => ({
          ...nextData,
          farmerHarvestNotice: nextData.farmerHarvestNotice ?? retainedReceipt,
          chaosCrystalMail: snapshot.features?.chaosCrystalMail === true ||
            (!directRead && snapshot.features?.chaosCrystalMail === undefined && current?.chaosCrystalMail === true),
          ordinaryChaosDelivery: resolveFarmOrdinaryChaosDelivery(snapshot.features, directRead, current?.ordinaryChaosDelivery),
          spiritOverview: parseFarmSpiritOverview(snapshot.spiritOverview) ??
            (!directRead && snapshot.spiritOverview === undefined &&
              current?.pets?.activePetId === nextData.pets?.activePetId &&
              current?.pets?.activeUntil === nextData.pets?.activeUntil ? current?.spiritOverview : null),
          caveLingyun: resolveCaveLingyunSnapshot({
            value: snapshot.caveLingyun,
            directRead,
            previous: current?.caveLingyun ?? null,
            sameDisplay: !directRead && snapshot.caveLingyun === undefined && current?.caveLingyun != null &&
              displayedPotSignature(current.warehouse) === displayedPotSignature(nextData.warehouse),
          }),
        }));
        setError(null);
        setConnection("normal");
        return true;
      } catch (cause) {
        if (sequence !== readSequence.current) return false;
        setData(null);
        if (recoveringThisRead || recoveryFailed.current) {
          recoveryFailed.current = true;
          setConnection("failed");
        }
        setPendingWorkshop(api?.pendingWorkshop() ?? []);
        setReauthenticateUrl(api?.getReauthenticationUrl() ?? null);
        setError(
          cause instanceof Error ? cause.message : "FARM_V2_STATE_FAILED",
        );
        return false;
      } finally {
        if (sequence === readSequence.current) {
          setPendingWorkshop(api?.pendingWorkshop() ?? []);
          setPendingFriends(api?.pendingFriends() ?? []);
          setLoading(false);
        }
      }
    },
    [api, launchToken],
  );

  useEffect(() => {
    // A new visit observes settled recharges; background reads stay cached.
    void refresh(undefined, true);
    let hiddenAt = 0;
    let lastResume = 0;
    const resume = () => {
      const now = Date.now();
      if (now - lastResume < 1000 || recoveryFailed.current || recovery.current || mutationInFlight.current) return;
      lastResume = now;
      void refresh();
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt >= 60_000) resume();
      hiddenAt = 0;
    };
    const pageShow = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pageshow", pageShow);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pageshow", pageShow);
      readSequence.current += 1;
    };
  }, [refresh]);

  const mutate = useCallback(
    async (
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
      onHarvestReceipt?: (notice:string) => void,
    ) => {
      if (!launchToken || mutationInFlight.current) return false;
      if (!Number.isInteger(landId) || landId < 1 || landId > 6) return false;
      mutationInFlight.current = true;
      setBusy(true);
      try {
        if (!api) throw new Error("FARM_V2_LAUNCH_TOKEN_REQUIRED");
        let result: unknown;
        if (operation === "unlockCoinLand")
          result = await api.unlockCoinLand(landId);
        else if (operation === "claimChaos") await api.claimChaosSeeds();
        else if (operation === "configureFarmer")
          await api.configureFarmer(landId, quantity === 1);
        else if (operation === "sow") result = await api.sow(landId);
        else if (operation === "harvest") result = await api.harvest(landId);
        else {
          if (!Number.isSafeInteger(quantity) || (quantity ?? 0) <= 0)
            throw new Error("INVALID_QUANTITY");
          if (operation === "purchaseSeeds")
            result = await api.purchaseSeeds(landId, quantity!);
          else result = await api.exchangeCrops(landId, quantity!);
        }
        // Use the server's post-commit state; older responses require a read.
        const confirmed = await refresh(result);
        if (confirmed && operation === "harvest" && result && typeof result === "object" && "harvestCarry" in result) {
          const receipt = describeFarmHarvestReceipts(result.harvestCarry,[landId]);
          if (receipt) onHarvestReceipt?.(receipt);
        }
        return confirmed;
      } catch (cause) {
        // Mutation failures do not invalidate the last confirmed farm snapshot.
        // In particular, insufficient local coins or a pending idempotent request
        // must not replace the whole farm with a fatal loading screen.
        // Only an explicitly invalid session requires reauthentication.
        const code = cause instanceof Error ? cause.message : "";
        const sessionInvalid = code === "FARM_SESSION_NOT_ACTIVE" ||
          code === "FARM_V2_LAUNCH_TOKEN_REQUIRED" ||
          code === "AUTH_REQUIRED";
        if (sessionInvalid) void refresh();
        setReauthenticateUrl(sessionInvalid ? api?.getReauthenticationUrl() ?? null : null);
        setError(cause instanceof FarmV2ApiError ? cause : code || "FARM_V2_MUTATION_FAILED");
        return false;
      } finally {
        mutationInFlight.current = false;
        setBusy(false);
      }
    },
    [api, launchToken, refresh],
  );

  const quickAction = useCallback(async (action: FarmV2QuickAction, approval?: string | null) => {
    if (!api || mutationInFlight.current) return undefined;
    mutationInFlight.current = true;
    setBusy(true);
    try {
      const result = await api.quickAction(action, approval);
      if (!result.confirmation) await refresh(result);
      return result;
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "FARM_V2_MUTATION_FAILED";
      if (code === "AUTH_REQUIRED" || code === "FARM_SESSION_NOT_ACTIVE") {
        void refresh();
        setReauthenticateUrl(api.getReauthenticationUrl());
      }
      setError(cause instanceof FarmV2ApiError ? cause : code);
      return undefined;
    } finally {
      mutationInFlight.current = false;
      setBusy(false);
    }
  }, [api, refresh]);

  const workshop = useCallback(
    async (command: WorkshopCommand, onShortage?: (shortages: SynthesisMaterialShortage[]) => void) => {
      if (!api || mutationInFlight.current) return false;
      mutationInFlight.current = true;
      setBusy(true);
      try {
        await api.workshop(command);
        setPendingWorkshop(api.pendingWorkshop());
        return await refresh();
      } catch (cause) {
        setPendingWorkshop(api.pendingWorkshop());
        const shortages = command.kind === "synthesize" ? synthesisMaterialShortages(cause) : null;
        if (shortages && onShortage) {
          setError(null);
          onShortage(shortages);
        } else {
          setError(cause instanceof Error ? cause.message : "WORKSHOP_FAILED");
        }
        return false;
      } finally {
        mutationInFlight.current = false;
        setBusy(false);
      }
    },
    [api, refresh],
  );
  const endSession = useCallback(async () => {
    if (!api) return;
    mutationInFlight.current = true;
    setBusy(true);
    try {
      await api.revokeSession();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "FARM_SESSION_REVOKE_FAILED",
      );
      return;
    } finally {
      mutationInFlight.current = false;
      setBusy(false);
    }
    readSequence.current += 1;
    latestFarmerReceipt.current = null;
    setLoading(false);
    setData(null);
    setReauthenticateUrl(api.getReauthenticationUrl());
    setError("FARM_SESSION_NOT_ACTIVE");
  }, [api]);
  const friendAction = useCallback(
    async (targetId: string, kind: "BORROW" | "ASSIST", landId: number) => {
      if (!api || mutationInFlight.current) return false;
      mutationInFlight.current = true;
      setBusy(true);
      try {
        const result = await api.friendAction(targetId, kind, landId);
        await refresh();
        return result.successful;
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "FRIEND_ACTION_FAILED",
        );
        return false;
      } finally {
        setPendingFriends(api.pendingFriends());
        mutationInFlight.current = false;
        setBusy(false);
      }
    },
    [api, refresh],
  );
  const readWallet = useCallback(() => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.readWallet();
  }, [api]);
  const readDailyActivity = useCallback(() => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.readDailyActivity();
  }, [api]);
  const claimDailyActivity = useCallback((milestone: number) => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.claimDailyActivity(milestone);
  }, [api]);
  const inspectDailyActivity = useCallback((kind: "warehouse" | "pet") => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.inspectDailyActivity(kind);
  }, [api]);
  const readRecurringTasks = useCallback(() => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.readRecurringTasks();
  }, [api]);
  const claimRecurringTask = useCallback((period: import("./recurringTaskTypes").FarmTaskPeriod, taskId: import("./recurringTaskTypes").FarmTaskId, periodKey: string) => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.claimRecurringTask(period, taskId, periodKey);
  }, [api]);
  const readChaosCrystalCycle = useCallback(() => {
    if (!api) return Promise.reject(new Error("AUTH_REQUIRED"));
    return api.readChaosCrystalCycle();
  }, [api]);
  const readCharmInventory = useCallback(() => {
    if (!api) throw new Error("AUTH_REQUIRED");
    return api.readCharmInventory();
  }, [api]);
  const readFieldBonusSources = useCallback(() => {
    if (!api) return Promise.reject(new Error("AUTH_REQUIRED"));
    return api.readFieldBonusSources();
  }, [api]);
  return {
    readFieldBonusSources,
    readCharmInventory,
    readChaosCrystalCycle,
    redeemRandomEarthPot: async () => {
      if (!api) throw new Error("AUTH_REQUIRED");
      return api.redeemRandomEarthPot();
    },
    redeemRandomYellowPot: async () => {
      if (!api) throw new Error("AUTH_REQUIRED");
      return api.redeemRandomYellowPot();
    },
    upgradePlanterPot: async (itemId: import("./planterUpgradeRules").PlanterUpgradeItem, potId: string) => {
      if (!api) throw new Error("AUTH_REQUIRED");
      return api.upgradePlanterPot(itemId,potId);
    },
    useTalisman: async (item: import("./talismanEffects").FarmTalisman, landId: number | null) => {
      if (!api) throw new Error("AUTH_REQUIRED");
      return api.useTalisman(item, landId);
    },
    readRecurringTasks,
    claimRecurringTask,
    readDailyActivity,
    claimDailyActivity,
    inspectDailyActivity,
    firstPurchaseApi: api,
    configureFarmerLand, farmerPending, farmerErrors,
    readSignIn: () => { if (!api) throw new Error("AUTH_REQUIRED"); return api.readSignIn(); },
    claimSignInToday: () => { if (!api) throw new Error("AUTH_REQUIRED"); return api.claimSignInToday(); },
    claimSignInMakeup: (day: number) => { if (!api) throw new Error("AUTH_REQUIRED"); return api.claimSignInMakeup(day); },
    claimSignInPerfect: () => { if (!api) throw new Error("AUTH_REQUIRED"); return api.claimSignInPerfect(); },
    readWallet,
    readSeedRecoveries: () => {if(!api) throw new Error("AUTH_REQUIRED"); return api.readSeedRecoveries();},
    resumeSeedPurchase: async (original:FarmSeedRecovery) => {
      if(!api || mutationInFlight.current) return false;
      mutationInFlight.current=true;setBusy(true);
      try { const result=await api.resumeSeedPurchase(original);return await refresh(result); }
      catch(cause) {setError(cause instanceof Error?cause.message:"FARM_SEED_RECOVERY_FAILED");return false;}
      finally {mutationInFlight.current=false;setBusy(false);}
    },
    pendingTransfers: () => api?.pendingTransfers() ?? [],
    transferCoins: async (direction: "in" | "out", amount: number) => {
      if (!api) throw new Error("AUTH_REQUIRED");
      if (mutationInFlight.current) throw new Error("FARM_OPERATION_BUSY");
      mutationInFlight.current = true;
      setBusy(true);
      try {
        return await api.transferCoins(direction, amount);
      } finally {
        mutationInFlight.current = false;
        setBusy(false);
      }
    },
    friendAction,
    pendingFriends,
    readFriends: () => {
      if (!api) throw new Error("AUTH_REQUIRED");
      return api.readFriends();
    },
    visitCave: (id: string, recordVisit = true) => {
      if (!api) throw new Error("AUTH_REQUIRED");
      return api.visitCave(id, recordVisit);
    },
    workshop,
    pendingWorkshop,
    endSession,
    data,
    connection,
    error,
    errorDetails,
    loading,
    busy,
    refresh,
    mutate,
    quickAction,
    reauthenticateUrl,
  };
}

