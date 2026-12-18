import { choicePlanterSku, fruitShopTransport, validPlanterSelection } from "./farmTerraceFruitShopTransport.ts";
import { assertTerraceShopReceipt } from "./farmTerraceShopReceipt.ts";
import { treasureTransport } from "./farmTerraceTreasureTransport.ts";
import { rankTransport } from "./farmV2RankTransport.ts";
import type { TerraceTransport } from "./terrace664/terrace664Transport";
import { terrace664PostPath, terrace664TerminalReceipt, terrace664Transport } from "./terrace664/farmTerrace664Transport";
import type { FarmTerraceChestTransport } from "./farmTerraceChestTransport";
import type { MeritWorkshopSnapshot, MeritWorkshopQuote } from "./farmV2MeritContract";
import type { FarmV2QuickAction, planFarmV2QuickAction } from "./farmV2QuickActionPlan";
// Shared with the UI so eligibility and receipt verification use the same tiers.
export const planterUpgradeTiers = {
  yellow_upgrade: {from:"黃",to:"玄"},
  mystic_upgrade: {from:"玄",to:"地"},
  earth_upgrade: {from:"地",to:"天"},
} as const;
export type PlanterUpgradeItem = keyof typeof planterUpgradeTiers;
export type FarmSeedRecovery = {requestId:string;landId:number;packs:number};
export type FarmCoinBalances = {
  coins: number;
  centralCoins: number;
  localCoinsEnabled: boolean;
};
/**
 * Farm V2 transport boundary. The server, never localStorage, owns all farm assets.
 * The launch token must be provided by the platform launch integration.
 * Do not persist it in browser storage or fall back to prototype GameContext.
 */
export type FarmRandomYellowPotRedemption =
  | { status: "redeemed" | "already_redeemed"; reward: { id: string; species: number; grade: string } }
  | { status: "missing_item" | "unverified_identity" };

export type FarmRandomEarthPotRedemption = FarmRandomYellowPotRedemption | {status: "recovery_required"};
export type FarmChaosCrystalCycle = {
  status: "ready" | "recovery_required";
  displayedGrade: import("./potRuntime").PotGrade | null;
  remainingActiveMs: number;
  mailDelivery: "active" | "paused" | "delayed" | "unknown";
};

const RANDOM_EARTH_POT_REDEMPTION = "farm/v2/consumables/random-earth-pot";
const RANDOM_YELLOW_POT_REDEMPTION = "farm/v2/consumables/random-yellow-pot";

export type FarmV2Land = {
  landId: number;
  lifecycle: "LOCKED" | "EMPTY" | "GROWING" | "MATURE";
  accessActive: boolean;
  plantedQuantity: number;
  plantedAt: string | null;
  maturesAt: string | null;
};

export type FarmV2Warehouse = {
  seeds: Record<string, number>;
  crops: Record<string, number>;
};

export type FarmV2State = {
  fieldBonusSources?: import("./farmFieldBonusSources").FarmFieldBonusSources;
  features?: { localCoins?: boolean };
  player: {
    userId?: string;
    warehouseState: FarmV2Warehouse;
    firstFarmEnteredAt: string | null;
    farmerState?: import("./farmerRuntime").FarmerState;
    chaosSeedState?: import("./chaosSeedRuntime").ChaosSeedState | null;
  };
  lands: FarmV2Land[];
};

export type FarmV2MutationResult = {
  land: FarmV2Land;
  warehouse: FarmV2Warehouse;
  creditedQuantity?: number;
  harvestCarry?: unknown;
};

export class FarmV2ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code);
    this.name = "FarmV2ApiError";
  }
}

export type SynthesisMaterialShortage = {
  name: "蘊靈砂" | "九霄玉髓";
  required: number;
  held: number;
  missing: number;
};

export function synthesisMaterialShortages(error: unknown): SynthesisMaterialShortage[] | null {
  if (!(error instanceof FarmV2ApiError) || error.status !== 409 ||
      error.code !== "FARM_MATERIALS_INSUFFICIENT") return null;
  const details = error.details as { shortages?: unknown } | null | undefined;
  if (!Array.isArray(details?.shortages) || !details.shortages.length || details.shortages.length > 2) return null;
  const shortages: SynthesisMaterialShortage[] = [];
  for (const entry of details.shortages) {
    if (!entry || typeof entry !== "object") return null;
    const { material, name, required, held, missing } = entry as Record<string, unknown>;
    if ((name !== "蘊靈砂" && name !== "九霄玉髓") || name !== material ||
        shortages.some(shortage => shortage.name === name) ||
        typeof required !== "number" || typeof held !== "number" || typeof missing !== "number" ||
        !Number.isSafeInteger(required) || !Number.isSafeInteger(held) ||
        !Number.isSafeInteger(missing) || held < 0 || missing <= 0 ||
        required - held !== missing) return null;
    shortages.push({ name, required, held, missing });
  }
  return shortages;
}

/** A 4xx refusal leaves nothing to reconcile; anything else may have been committed. */
export function terraceWriteUnconfirmed(error: unknown): boolean {
  if (error instanceof FarmV2ApiError) {
    return error.status >= 500 || [401, 403, 408, 429].includes(error.status);
  }
  return true;
}

export function createFarmV2Api(input: {
  baseUrl: string;
  launchToken: string;
}) {
  const { baseUrl, launchToken } = input;
  if (!launchToken.trim()) throw new Error("FARM_V2_LAUNCH_TOKEN_REQUIRED");
  const normalizedApiBase = new URL(baseUrl);
  const localDev =
    normalizedApiBase.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(normalizedApiBase.hostname);
  if (normalizedApiBase.protocol !== "https:" && !localDev)
    throw new Error("FARM_V2_SECURE_API_REQUIRED");
  if (
    normalizedApiBase.username ||
    normalizedApiBase.password ||
    normalizedApiBase.search ||
    normalizedApiBase.hash
  )
    throw new Error("FARM_V2_INVALID_API_BASE");
  const endpoint = (path: string) => {
    const normalizedPath = path.startsWith("/") ? path.slice(1) : path;
    const normalizedBase = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";
    return new URL(normalizedPath, normalizedBase).toString();
  };

  const browserOrigin = (globalThis as { location?: { origin?: string } })
    .location?.origin;
  const browserResume = launchToken === "browser-session";
  if (
    browserResume &&
    (!browserOrigin || normalizedApiBase.origin !== browserOrigin)
  )
    throw new Error("FARM_V2_SAME_ORIGIN_SESSION_REQUIRED");
  const authHeader = (token: string): Record<string, string> =>
    token === "cookie-session" ? {} : { Authorization: `Bearer ${token}` };
  let revoked = false;
  let sessionPromise: Promise<string> | null = null;
  let reauthenticateUrl: string | null = null;
  const pendingRequests = new Map<string, string>();
  let journalKey: string | null = null;
  let mountainPlantGeneration=0;
  let mountainWorkshopOpen=false;
  let transferInFlight = false;
  function savePendingRequests() {
    if (!journalKey) return;
    try {
      sessionStorage.setItem(
        journalKey,
        JSON.stringify(Object.fromEntries(pendingRequests)),
      );
    } catch {
      /* Storage may be disabled; in-memory IDs still protect active retries. */
    }
  }
  function restorePendingRequests(userId: string) {
    journalKey = `farm-v2:pending:${normalizedApiBase.toString()}:${userId}`;
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(journalKey) ?? "{}",
      ) as Record<string, unknown>;
      for (const [operation, id] of Object.entries(saved)) {
        // An invalid legacy/browser-storage record must not prevent recovery
        // of other valid requests, especially an unconfirmed transfer.
        try {
          const key: unknown = JSON.parse(operation);
          if (!Array.isArray(key) || key.length !== 2 || typeof key[0] !== "string" || !key[0].startsWith("farm/v2/")) continue;
          if (typeof id === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(id)) pendingRequests.set(operation, id);
        } catch { /* Skip only this malformed record; preserve valid keys. */ }
      }
    } catch {
      /* No credential is read from browser storage. */
    }
  }
  async function decode<T>(response: Response): Promise<T> {
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        status?: string;
        reauthenticateUrl?: string;
        details?: unknown;
      } | null;
      if (payload?.reauthenticateUrl) {
        const login = new URL(payload.reauthenticateUrl);
        if (
          (login.protocol === "https:" ||
            (login.protocol === "http:" &&
              ["localhost", "127.0.0.1", "[::1]"].includes(login.hostname))) &&
          !login.username &&
          !login.password
        )
          reauthenticateUrl = login.toString();
      }
      throw new FarmV2ApiError(
        response.status,
        payload?.error ??
          (response.url.includes("/farm/v2/signin") ? payload?.status : undefined) ??
          "FARM_V2_REQUEST_FAILED",
        payload?.details,
      );
    }
    return response.json() as Promise<T>;
  }
  async function timedFetch(
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    const started = performance.now();
    let status = 0;
    try {
      const response = await fetch(endpoint(path), init);
      status = response.status;
      return response;
    } finally {
      console.info(
        "FARM_REQUEST_TIMING",
        JSON.stringify({
          path: path.split("?")[0],
          method: init.method ?? "GET",
          status,
          durationMs: Math.round(performance.now() - started),
        }),
      );
    }
  }
  async function session(): Promise<string> {
    if (revoked) throw new FarmV2ApiError(401, "FARM_SESSION_NOT_ACTIVE");
    sessionPromise ??= (async () => {
      const response = await timedFetch("farm/v2/session", {
        method: browserResume ? "GET" : "POST",
        headers: browserResume
          ? {}
          : { Authorization: `Bearer ${launchToken}` },
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      const result = await decode<{
        userId: string;
        sessionToken: string;
        reauthenticateUrl: string;
      }>(response);
      if (
        typeof result.userId !== "string" ||
        !result.userId ||
        typeof result.sessionToken !== "string" ||
        !(
          result.sessionToken.startsWith("fvs1.") ||
          (normalizedApiBase.origin === browserOrigin &&
            result.sessionToken === "cookie-session")
        ) ||
        typeof result.reauthenticateUrl !== "string"
      )
        throw new Error("INVALID_FARM_SESSION_RESPONSE");
      restorePendingRequests(result.userId);
      const login = new URL(result.reauthenticateUrl);
      if (
        login.protocol !== "https:" &&
        !(
          login.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(login.hostname)
        )
      )
        throw new Error("INVALID_FARM_SESSION_RESPONSE");
      if (login.username || login.password)
        throw new Error("INVALID_FARM_SESSION_RESPONSE");
      reauthenticateUrl = login.toString();
      return result.sessionToken;
    })().catch((error) => {
      sessionPromise = null;
      throw error;
    });
    return sessionPromise;
  }
  const terraceShopRefusal=(code:string)=>
    /^FARM_FRUIT_(SKU_UNKNOWN|QUANTITY|STOCK_EXHAUSTED|BALANCE_INSUFFICIENT|AMOUNT_OVERFLOW|LEDGER_DRIFT)$/.test(code) ||
    /^FARM_TREASURE_(SLOT_INVALID|PIECE_UNKNOWN|NOT_OWNED|PIECE_IN_USE)$/.test(code);
  async function request<T>(
    path: string,
    method: "GET" | "POST",
    body?: unknown,
    resumeFromState = false,
    originalRequestId?: string,
  ): Promise<T> {
    const token = resumeFromState ? "cookie-session" : await session();
    // Response negotiation must not change durable operation identity: a
    // pending purchase from the older client must keep its original key.
    const upgradeBody = path === "farm/v2/consumables/planter-upgrade"
      ? body as {itemId:PlanterUpgradeItem;potId:string} : undefined;
    // A previously unacknowledged old Mystic request keeps its original ID.
    const terraceWrite = method === "POST" && terrace664PostPath(path);
    const chestWrite = method === "POST" && path === "farm/v2/terrace/chests";
    const durableTerrace = terraceWrite || chestWrite;
    const stableBody = durableTerrace ? Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([key])=>key!==(chestWrite?"id":"requestId"))) : body;
    const operation = upgradeBody?.itemId==="mystic_upgrade"
      ? JSON.stringify(["farm/v2/consumables/mystic-pot",{potId:upgradeBody.potId}])
      : JSON.stringify([path.replace(/\?snapshot=1$/, ""), stableBody]);
    if (originalRequestId && (!/^[A-Za-z0-9._:-]{1,120}$/.test(originalRequestId) || (!durableTerrace && pendingRequests.has(operation) && pendingRequests.get(operation) !== originalRequestId))) throw new Error("FARM_SEED_RECOVERY_CONFLICT");
    const requestId =
      method === "POST"
        ? ((durableTerrace ? pendingRequests.get(operation) : undefined) ?? originalRequestId ?? pendingRequests.get(operation) ?? crypto.randomUUID())
        : undefined;
    // The voucher RPC requires the same durable ID in the body and header.
    // Keep the ID out of the operation key so retries can find it.
    const voucherGrade = path === RANDOM_YELLOW_POT_REDEMPTION ? "黃"
      : path === RANDOM_EARTH_POT_REDEMPTION ? "地" : undefined;
    const donation = path === "farm/v2/merit" && (body as { kind?: string } | undefined)?.kind === "donateMerit"
      ? body as { kind: "donateMerit"; amount: number } : undefined;
    const requestBody = voucherGrade && requestId
      ? { requestId } : donation && requestId ? { ...donation, requestId } : durableTerrace && requestId ? {...stableBody as Record<string,unknown>,[chestWrite?"id":"requestId"]:requestId} : body;
    if (requestId) pendingRequests.set(operation, requestId);
    savePendingRequests();
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await timedFetch(path, {
          method,
          headers: {
            ...authHeader(token),
            ...(requestId ? { "x-request-id": requestId } : {}),
            ...(requestBody !== undefined
              ? { "content-type": "application/json" }
              : {}),
          },
          ...(requestBody !== undefined ? { body: JSON.stringify(requestBody) } : {}),
          cache: "no-store",
          redirect: "error",
          // Backend acknowledgement 50s < host proxy 55s < browser 60s.
          signal: AbortSignal.timeout(60_000),
        });
        const result = await decode<T>(response);
        if (method === "POST" && path === "farm/v2/terrace/team/create") {
          const receipt = result as {status?:string;charged?:number;teamId?:unknown;week?:unknown} | null;
          if (receipt?.status !== "created" || receipt.charged !== 88 ||
              typeof receipt.teamId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(receipt.teamId) ||
              typeof receipt.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(receipt.week))
            throw new Error("FARM_TERRACE_TEAM_RECEIPT_INVALID");
        }
        if (terraceWrite && !terrace664TerminalReceipt(result)) return result;
        if (chestWrite) {
          const receipt=result as {status?:unknown;items?:unknown;totals?:unknown}|null;
          if (receipt?.status!=="opened" || !Array.isArray(receipt.items) || !receipt.totals ||
              typeof receipt.totals!=="object" || Array.isArray(receipt.totals)) return result;
        }
        if(method==="POST"&&path==="farm/v2/workshop"&&(body as {kind?:string}|undefined)?.kind==="plantMountain"){
          const receipt=result as {status?:unknown;kind?:unknown;requestId?:unknown;species?:unknown}|null;
          if(receipt?.status!=="committed"||receipt.kind!=="plantMountain"||receipt.requestId!==requestId||
             receipt.species!==(body as {species?:unknown}).species)throw Error("MOUNTAIN_PLANT_UNCONFIRMED");
        }
        if (method === "POST" && requestId && (path === "farm/v2/terrace/fruit-shop" || path === "farm/v2/terrace/treasure-display")) assertTerraceShopReceipt(path,requestBody,requestId,result);
        if (donation) {
          const receipt = result as {status?:string;requestId?:string;coins?:number;merit?:number} | null;
          if (receipt?.status !== "committed" || receipt.requestId !== requestId ||
              receipt.coins !== donation.amount || receipt.merit !== donation.amount)
            throw new Error("FARM_MERIT_RECEIPT_INVALID");
        }
        if (voucherGrade) {
          const receipt = result as Partial<FarmRandomEarthPotRedemption> | null;
          if (voucherGrade === "地" && receipt?.status === "recovery_required") {
            // An unresolved acknowledgement must not mint a new voucher operation.
            return result;
          }
          if (!receipt || !["redeemed", "already_redeemed", "missing_item", "unverified_identity"].includes(receipt.status ?? "") ||
              ((receipt.status === "redeemed" || receipt.status === "already_redeemed") &&
               (typeof receipt.reward?.id !== "string" || !receipt.reward.id ||
                !Number.isInteger(receipt.reward.species) || receipt.reward.species < 1 || receipt.reward.species > 6 ||
                receipt.reward.grade !== voucherGrade))) {
            // An invalid acknowledgement is not proof of rollback. Retain the request ID.
            throw new Error("FARM_VOUCHER_RECEIPT_INVALID");
          }
        }
        if (upgradeBody) {
          const receipt = result as {successful?:boolean;potId?:string;species?:number;itemId?:string;fromGrade?:string;toGrade?:string} | null;
          const rule=planterUpgradeTiers[upgradeBody.itemId];
          const legacy=upgradeBody.itemId==="mystic_upgrade" && receipt?.itemId===undefined &&
            receipt?.fromGrade===undefined && receipt?.toGrade===undefined;
          if (!receipt?.successful || receipt.potId!==upgradeBody.potId || !Number.isInteger(receipt.species) ||
              receipt.species!<1 || receipt.species!>6 ||
              (!legacy&&(receipt.itemId!==upgradeBody.itemId||receipt.fromGrade!==rule.from||receipt.toGrade!==rule.to))) {
            throw new Error("FARM_PLANTER_RECEIPT_INVALID");
          }
        }
        pendingRequests.delete(operation);
        savePendingRequests();
        return result;
      } catch (error) {
        const retryable =
          error instanceof TypeError ||
          (error instanceof Error &&
            ["TimeoutError", "AbortError"].includes(error.name)) ||
          (error instanceof FarmV2ApiError &&
            [502, 503, 504].includes(error.status));
        if (
          !durableTerrace &&
          error instanceof FarmV2ApiError &&
          error.status < 500 &&
          ![401, 403].includes(error.status) &&
          // A 409 may describe an unresolved primary or compensation, rather
          // than a rejected operation. Preserve its identity until confirmed.
          (error.status !== 409 ||
            error.code === "FARM_MUTATION_COMPENSATED" ||
            error.code === "MISSION_NOT_COMPLETE" ||
            error.code === "FARM_COIN_INSUFFICIENT" ||
            (path === "farm/v2/wallet/transfer" &&
              error.code === "INSUFFICIENT_FUNDS") ||
            error.code === "FARM_COIN_BALANCE_LIMIT" ||
            // A validated material refusal precedes debit under either settlement path.
            (path === "farm/v2/workshop" && (body as { kind?: unknown } | undefined)?.kind === "synthesize" &&
              synthesisMaterialShortages(error) !== null) ||
            error.code === "MISSION_ALREADY_CLAIMED" ||
            terraceShopRefusal(error.code) ||
            error.code.startsWith("CORE_COIN_LAND_"))
        ) {
          pendingRequests.delete(operation);
          savePendingRequests();
        }
        // At most one automatic retry, using the same operation/request ID.
        // Unconfirmed requests retain their ID for a subsequent explicit retry.
        if (!retryable || attempt >= 1) throw error;
      }
    }
  }

  const pendingMeritAmount = () => [...pendingRequests.keys()].flatMap(key => {
        const [path, body] = JSON.parse(key) as [string, {kind?:string;amount?:number}|null];
        return path === "farm/v2/merit" && body?.kind === "donateMerit" &&
          Number.isSafeInteger(body.amount) && body.amount! > 0 ? [body.amount!] : [];
      })[0];
  /** Unconfirmed writes for one path, with the request id the server will dedupe on. */
  const pendingJournal = <T extends object>(path: string) =>
    [...pendingRequests.entries()].flatMap(([key, id]) => {
      try {
        const [savedPath, body] = JSON.parse(key) as [unknown, T | null];
        return savedPath === path && body && typeof body === "object" ? [[body, id] as const] : [];
      } catch { return []; }
    });

  const pendingTransfers = () =>
    [...pendingRequests.keys()].flatMap((key) => {
      const [path, body] = JSON.parse(key) as [
        string,
        { direction?: unknown; amount?: unknown } | null,
      ];
      return path === "farm/v2/wallet/transfer" &&
        body &&
        (body.direction === "in" || body.direction === "out") &&
        typeof body.amount === "number"
        ? [{ direction: body.direction as "in" | "out", amount: body.amount }]
        : [];
    });
  return {
    readHeavenCapability: async () => (await request<{rankRead?:unknown}>("farm/v2/capabilities", "GET"))?.rankRead === true,
    rankTransport: rankTransport((path, method) => request<unknown>(path, method)),
    readMountainState: async () => {
      const generation=++mountainPlantGeneration;
      mountainWorkshopOpen=false;
      const state=await request<{plantEnabled?:unknown;plantMode?:unknown}|null>("farm/v2/mountain/state","GET");
      if(generation===mountainPlantGeneration)
        mountainWorkshopOpen=state?.plantEnabled===true&&state.plantMode==="workshop";
      return state;
    },
    mountainPlant: {
      pending: () => mountainWorkshopOpen ? pendingJournal<{species?:unknown;kind?:unknown}>("farm/v2/workshop").flatMap(([b,id])=>
        b.kind==="plantMountain"&&typeof b.species==="number"&&Number.isInteger(b.species)&&b.species>=1&&b.species<=6
          ? [{species:b.species,requestId:id}]:[]) : [],
      commit: (species:number,requestId:string) => {
        if(!mountainWorkshopOpen)throw Error("MOUNTAIN_PLANT_CLOSED");
        if(!Number.isInteger(species)||species<1||species>6)throw Error("MOUNTAIN_INPUT");
        if(pendingJournal<{requestId?:unknown}>("farm/v2/mountain/plant").some(([b,id])=>b.requestId===id))
          throw Error("MOUNTAIN_PRIOR_AUTHORITY_UNCONFIRMED");
        return request<unknown>("farm/v2/workshop","POST",{kind:"plantMountain",species},false,requestId);
      },
    },
    terrace664Transport: (()=> {
      const {fixedGrid: _previewOnly, ...live}=terrace664Transport(
        (path, method, body, id)=>request<unknown>(path,method,body,false,id),()=>crypto.randomUUID());
      return live;
    })(),
    terraceChestTransport: {
      read: ()=>request<unknown>("farm/v2/terrace/chests","GET"),
      open: ({tier,mode,id})=>request<unknown>("farm/v2/terrace/chests","POST",{tier,mode,id},false,id),
      pending: ()=>pendingJournal<{tier?:unknown;mode?:unknown}>("farm/v2/terrace/chests").flatMap(([body,id])=>
        (body.tier==="F" || body.tier==="L" || body.tier==="X") && (body.mode==="one" || body.mode==="all")
        ? [{tier:body.tier,mode:body.mode,id}] : []),
    } satisfies FarmTerraceChestTransport,
    readOnlyTerrace: {
      read: () => request<unknown>("farm/v2/terrace/grid", "GET"),
      boards: () => request<unknown>("farm/v2/terrace/grid/boards", "GET"),
      quests: () => request<unknown>("farm/v2/terrace/grid/quests", "GET"),
      strike: () => Promise.reject(new Error("FARM_TERRACE_WRITE_CLOSED")),
      activate: () => Promise.reject(new Error("FARM_TERRACE_WRITE_CLOSED")),
      useDamage: () => Promise.reject(new Error("FARM_TERRACE_WRITE_CLOSED")),
      gonggong: () => Promise.reject(new Error("FARM_TERRACE_WRITE_CLOSED")),
    } satisfies TerraceTransport,
    readTerraceCommerce: async () => {
      const caps = await request<{terrace?: {fruitShop?:unknown; treasureDisplay?:unknown; grid664?:unknown; grid664LiveRead?:unknown; grid664Writes?:unknown; chestOpen?:unknown; eventLive?:unknown;teamCreate?:unknown}}>("farm/v2/capabilities", "GET");
      return { fruitShop: caps?.terrace?.fruitShop === true, treasureDisplay: caps?.terrace?.treasureDisplay === true, grid664: caps?.terrace?.grid664 === true, grid664LiveRead: caps?.terrace?.grid664LiveRead === true, grid664Writes: caps?.terrace?.grid664Writes === true, chestOpen: caps?.terrace?.chestOpen === true, eventLive: caps?.terrace?.eventLive === true,
        teamCreate: caps?.terrace?.teamCreate === true && normalizedApiBase.origin === globalThis.location?.origin };
    },
    terraceTeamCreate: {
      pending: () => pendingJournal<{name:string;badge:number}>("farm/v2/terrace/team/create")[0]?.[0],
      create: async (name: string, badge: number) => {
        if (normalizedApiBase.origin !== globalThis.location?.origin) throw new Error("FARM_TERRACE_TEAM_SAME_ORIGIN_REQUIRED");
        await session();
        const path = "farm/v2/terrace/team/create";
        const pending = pendingJournal<{name:string;badge:number}>(path)[0]?.[0];
        if (pending && (pending.name !== name || pending.badge !== badge)) throw new Error("FARM_TERRACE_TEAM_PENDING");
        return request<{status:"created";charged:88;teamId:string;week:string}>(path,"POST",{name,badge});
      },
    },
    terraceFruitShopTransport: fruitShopTransport(
      (path, method, body, id) => request<unknown>(path, method, body, false, id),
      () => crypto.randomUUID(),
      () => pendingJournal<{ sku?: unknown; quantity?: unknown; selectedSpecies?: unknown }>("farm/v2/terrace/fruit-shop")
        .flatMap(([body, requestId]) => {
          if (typeof body?.sku !== "string" || typeof body.quantity !== "number") return [];
          const intent = { sku: body.sku, quantity: body.quantity, requestId };
          if (body.sku !== choicePlanterSku) return body.selectedSpecies === undefined ? [intent] : [];
          return validPlanterSelection(body.selectedSpecies, body.quantity)
            ? [{ ...intent, selectedSpecies: body.selectedSpecies }] : [];
        }),
    ),
    terraceTreasureTransport: treasureTransport(
      (path, method, body, id) => request<unknown>(path, method, body, false, id),
      () => crypto.randomUUID(),
      () => pendingJournal<{ slot?: unknown; piece?: unknown }>("farm/v2/terrace/treasure-display").flatMap(([body, requestId]) =>
        typeof body?.slot === "number" && (body.piece === null || typeof body.piece === "string")
          ? [{ slot: body.slot, piece: body.piece as string | null, requestId }] : []),
    ),
    readMeritCapability: async () => (await request<{merit?:boolean}>("farm/v2/capabilities", "GET"))?.merit === true,
    meritTransport: {
      state: () => request<MeritWorkshopSnapshot>("farm/v2/merit", "GET"),
      pendingAmount: pendingMeritAmount,
      quote: async (amount: number) => {
        const result = await request<MeritWorkshopQuote>("farm/v2/merit", "POST", {kind:"quoteMeritDonation", amount});
        if (result?.amount !== amount || typeof result.eligible !== "boolean") throw new Error("FARM_MERIT_QUOTE_INVALID");
        return result;
      },
      donate: async (amount: number) => {
        await session();
        const pending = pendingMeritAmount();
        if (pending !== undefined && pending !== amount) throw new Error("FARM_MERIT_PENDING_OTHER_AMOUNT");
        const result = await request<{status:"committed"}>("farm/v2/merit", "POST", {kind:"donateMerit", amount});
        return result;
      },
    },
    getReauthenticationUrl: () => reauthenticateUrl,
    revokeSession: async () => {
      const token = await session();
      await decode(
        await timedFetch("farm/v2/session", {
          method: "POST",
          headers: {
            ...authHeader(token),
            "content-type": "application/json",
          },
          body: JSON.stringify({ action: "revoke" }),
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        }),
      );
      revoked = true;
      sessionPromise = null;
    },
    useTalisman: (item: import("./talismanEffects").FarmTalisman, landId: number | null) =>
      request<{successful:boolean;creditedQuantity?:number;harvestCarry?:unknown;harvestedLandIds?:number[];acceleratedLandIds?:number[];protectionExpiresAt?:string}>("farm/v2/consumables/use","POST",{item,landId}),
    upgradePlanterPot: (itemId: PlanterUpgradeItem, potId: string) => request<{successful:true;potId:string;species:number;toGrade?:string}>("farm/v2/consumables/planter-upgrade", "POST", {itemId,potId}),
    redeemRandomYellowPot: () => request<FarmRandomYellowPotRedemption>(RANDOM_YELLOW_POT_REDEMPTION, "POST"),
    redeemRandomEarthPot: () => request<FarmRandomEarthPotRedemption>(RANDOM_EARTH_POT_REDEMPTION, "POST"),
    readChaosCrystalCycle: () => request<unknown>("farm/v2/chaos-crystal/sync", "POST", {}),
    readCharmInventory: () => request<import("./treasureBagInventory").FarmCharmInventory>("farm/v2/consumables", "GET"),
    readRecurringTasks: () => request<import("./recurringTaskTypes").FarmRecurringTaskSnapshot>("farm/v2/tasks", "GET"),
    claimRecurringTask: (period: import("./recurringTaskTypes").FarmTaskPeriod, taskId: import("./recurringTaskTypes").FarmTaskId, periodKey: string) =>
      request<import("./recurringTaskTypes").FarmRecurringTaskSnapshot>("farm/v2/tasks/claim", "POST", {period, taskId, periodKey}),
    readDailyActivity: () => request<import("./dailyActivityTypes").DailyActivitySnapshot>("farm/v2/activity", "GET"),
    claimDailyActivity: (milestone: number) => request<import("./dailyActivityTypes").DailyActivitySnapshot>("farm/v2/activity/claim", "POST", {milestone}),
    inspectDailyActivity: (kind: "warehouse" | "pet") => request<import("./dailyActivityTypes").DailyActivitySnapshot>("farm/v2/activity/inspect", "POST", {kind}),
    readSignIn: () => request<import("../../signInBridge").SignInSnapshot>("farm/v2/signin", "GET"),
    claimSignInToday: () => request<{status:string}>("farm/v2/signin/claim", "POST", {}),
    claimSignInMakeup: (cycleDay: number) =>
      request<{status:string}>("farm/v2/signin/makeup", "POST", {cycleDay}),
    claimSignInPerfect: () => request<{status:string}>("farm/v2/signin/perfect", "POST", {}),
    claimChaosSeeds: () => request<unknown>("farm/v2/chaos/claim", "POST"),
    configureFarmer: (landId: number, enabled: boolean) =>
      request<{ farmer: import("./farmerRuntime").FarmerState }>(`farm/v2/farmer/${landId}`, "POST", { enabled }),
    workshop: (command: import("./workshopRuntime").WorkshopCommand) =>
      request<unknown>("farm/v2/workshop", "POST", command),
    pendingWorkshop: () =>
      [...pendingRequests.keys()].flatMap((key) => {
        const [path, command] = JSON.parse(key);
        return path === "farm/v2/workshop"
          ? [command as import("./workshopRuntime").WorkshopCommand]
          : [];
      }),
    pendingFriends: () =>
      [...pendingRequests.keys()].flatMap((key) => {
        const [path, body] = JSON.parse(key);
        const match = /^farm\/v2\/friends\/([^/]+)\/actions$/.exec(path);
        return match
          ? [
              {
                targetId: decodeURIComponent(match[1]),
                kind: body.kind as "BORROW" | "ASSIST",
                landId: body.landId as number,
              },
            ]
          : [];
      }),
    readFieldBonusSources: () =>
      request<{ fieldBonusSources?: import("./farmFieldBonusSources").FarmFieldBonusSources }>("farm/v2/bonuses", "GET"),
    readFriends: () =>
      request<{ friends: { id: string }[] }>("farm/v2/friends", "GET"),
    readFriendsStatus: (ids:readonly string[]) =>
      request<unknown>("farm/v2/friends/status?"+new URLSearchParams({ids:ids.join(",")}), "GET"),
    visitCave: (id: string, recordVisit = true) =>
      request<import("./publicCave").FarmV2PublicCave & {activityRecorded?: boolean}>(
        `farm/v2/friends/${encodeURIComponent(id)}/cave${recordVisit ? `?taskVisit=${crypto.randomUUID()}` : ""}`,
        "GET",
      ),
    friendAction: (
      targetId: string,
      kind: "BORROW" | "ASSIST",
      landId: number,
    ) =>
      request<{ successful: boolean }>(
        `farm/v2/friends/${encodeURIComponent(targetId)}/actions`,
        "POST",
        { kind, landId },
      ),
    readSeedRecoveries: () => request<{purchases:FarmSeedRecovery[]}>("farm/v2/recovery/seeds","GET"),
    resumeSeedPurchase: (original:FarmSeedRecovery) => {
      if (!Number.isInteger(original.landId) || original.landId < 1 || original.landId > 5 || !Number.isSafeInteger(original.packs) || original.packs <= 0 || original.packs > 2147483647 || !/^[A-Za-z0-9._:-]{1,120}$/.test(original.requestId)) throw new Error("INVALID_FARM_SEED_RECOVERY");
      return request<unknown>(`farm/v2/seeds/${original.landId}/purchase?snapshot=1`,"POST",{packs:original.packs},false,original.requestId);
    },
    readFirstPurchase: () => request<{plans:{plan_id:"A"|"B"|"C";paid_at:string;purchased_crystals:number;bonus_crystals_total:number}[];claimedDays:{plan_id:string;claim_day:number}[]}>("farm/v2/first-purchase","GET"),
    claimFirstPurchase: (planId:"A"|"B"|"C",day:1|2|3) =>
      request<{status:string}>("farm/v2/first-purchase/claim","POST",{planId,day}),
    readWallet: () => request<FarmCoinBalances>("farm/v2/wallet", "GET"),
    pendingTransfers,
    transferCoins: async (direction: "in" | "out", amount: number) => {
      // Acquire before the first await: parallel callers must not both pass
      // the pending-journal check before request() records their commands.
      if (transferInFlight) throw new Error("FARM_TRANSFER_PENDING");
      transferInFlight = true;
      try {
        // Restore the per-user journal before deciding whether a NEW transfer is allowed.
        await session();
        const pending = pendingTransfers();
        if (pending.some((p) => p.direction !== direction || p.amount !== amount)) throw new Error("FARM_TRANSFER_PENDING");
        return await request<FarmCoinBalances>("farm/v2/wallet/transfer", "POST", { direction, amount });
      } finally { transferInFlight = false; }
    },
    readState: async (options?: { refreshPaid?: boolean }) => {
      const path = options?.refreshPaid ? "farm/v2/state?refreshPaid=1" : "farm/v2/state";
      if (!browserResume || sessionPromise)
        return request<FarmV2State>(path, "GET");
      if (revoked) throw new FarmV2ApiError(401, "FARM_SESSION_NOT_ACTIVE");
      // This same-origin request already carries the HttpOnly cookie and the
      // server validates it before returning state. A session preflight would
      // repeat that verification and add a sequential network round trip.
      reauthenticateUrl = new URL(
        "/api/apps/qiankun-futian/launch?farmV2=1",
        normalizedApiBase.origin,
      ).toString();
      const state = await request<FarmV2State>(
        path,
        "GET",
        undefined,
        true,
      );
      if (
        typeof state?.player?.userId !== "string" ||
        !state.player.userId.trim()
      )
        throw new Error("INVALID_FARM_STATE_RESPONSE");
      restorePendingRequests(state.player.userId);
      sessionPromise = Promise.resolve("cookie-session");
      return state;
    },
    unlockCoinLand: (landId: number) =>
      request<unknown>(`farm/v2/lands/${landId}/unlock?snapshot=1`, "POST"),
    quickAction: (action: FarmV2QuickAction, approval?: string | null) =>
      request<FarmV2MutationResult & {
        harvested?: number[];
        sown?: number[];
        confirmation: { quote: string; purchases: ReturnType<typeof planFarmV2QuickAction>["purchases"] } | null;
      }>("farm/v2/quick-actions", "POST", { action, approval }),
    sow: (landId: number) =>
      request<FarmV2MutationResult>(
        `farm/v2/lands/${landId}/sow?snapshot=1`,
        "POST",
      ),
    harvest: (landId: number) =>
      request<FarmV2MutationResult>(
        `farm/v2/lands/${landId}/harvest?snapshot=1`,
        "POST",
      ),
    purchaseSeeds: (landId: number, packs: number) =>
      request<unknown>(`farm/v2/seeds/${landId}/purchase?snapshot=1`, "POST", {
        packs,
      }),
    exchangeCrops: (landId: number, cropQuantity: number) =>
      request<unknown>(`farm/v2/crops/${landId}/exchange?snapshot=1`, "POST", {
        cropQuantity,
      }),
  };
}

