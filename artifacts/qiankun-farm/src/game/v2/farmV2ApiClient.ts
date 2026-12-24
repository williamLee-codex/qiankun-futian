import { choicePlanterSku, fruitShopTransport, validPlanterSelection } from "./farmTerraceFruitShopTransport.ts";
import { assertTerraceShopReceipt } from "./farmTerraceShopReceipt.ts";
import { treasureTransport } from "./farmTerraceTreasureTransport.ts";
import { AUTO_PURCHASE, AUTO_TOGGLE, parseAutoState, parseAutoToggle, parseAutoReceipt, type AutoIntent, type AutoScope, type AutoToggle } from "./terrace664/terraceAutoHunt";
import { BENEFIT_DEED_READ, BENEFIT_OPT, isBenefitPath, parseBenefitIntent, parseBenefitReceipt, parseDeedStatus, parseRandomStatus, type BenefitReceipt, type BenefitIntent } from "./terrace664/terraceTeamBenefits";
import {validChestCommand,validChestReceipt,type FarmTerraceChestCommand} from "./farmTerraceChestTransport";
const CHEST_PATH="farm/v2/terrace/chests";
import { journalReleasedFriendBatch, makeReleasedFriendBatchTransport } from "./farmReleasedFriendBatchTransport";
import { terrace664Transport, terrace664TerminalReceipt, TERRACE_664_EVENT_PATH } from "./terrace664/farmTerrace664Transport.ts";
import { parseGonggongScope,parseNativeGonggongReceipt,parseTerraceEventIntent, parseTerraceEventOutcome, parseTerraceTalismanIntent, parseTerraceTalismanReceipt } from "./terrace664/terrace664Transport.ts";
import type { TerraceEventIntent, TerraceTalismanIntent,TerraceMutationScope } from "./terrace664/terrace664Transport.ts";
import { recoverFarmConnection } from "./farmConnectionRecovery.ts";
import {interpretCreateResult,isTeamCreateDefiniteConflict} from "./terrace664/teamCreateOutcome.ts";
import {reviewBadge,reviewTeamName} from "./terrace664/teamNameReview.ts";
import { rankTransport } from "./farmV2RankTransport.ts";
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

const terraceShopRefusal=(code:string)=>
  /^FARM_FRUIT_(INPUT|SKU_UNKNOWN|QUANTITY|STOCK_EXHAUSTED|BALANCE_INSUFFICIENT|AMOUNT_OVERFLOW|LEDGER_DRIFT|PIECE_OWNED|PIECE_QUANTITY|WAREHOUSE_LIMIT|SPECIES_SELECTION)$/.test(code) ||
  /^FARM_TREASURE_(INPUT|SLOT_INVALID|PIECE_UNKNOWN|NOT_OWNED|PIECE_IN_USE|LOCKED|UNCHANGED)$/.test(code);
/** Only an authoritative, known refusal leaves nothing to reconcile. */
export function terraceWriteUnconfirmed(error: unknown): boolean {
  return !(error instanceof FarmV2ApiError && error.status<500 && terraceShopRefusal(error.code));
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
  let browserResume = launchToken === "browser-session";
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
  let pendingOwner: string | null = null;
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
    if (pendingOwner !== userId) pendingRequests.clear();
    pendingOwner = userId;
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

  const teamCreatePath = "farm/v2/terrace/team/create";
  let teamUserId: string | undefined;
  async function teamJournalKey() {
    if (normalizedApiBase.origin !== browserOrigin) throw new Error("FARM_TERRACE_TEAM_SAME_ORIGIN_REQUIRED");
    await session();
    if (!teamUserId) throw new Error("FARM_TERRACE_TEAM_IDENTITY_REQUIRED");
    return `farm-v2:ordinary-create:${normalizedApiBase.toString()}:${teamUserId}`;
  }
  function readTeamIntent(key: string): { name: string; badge: number; requestId: string } | null {
    const stored = sessionStorage.getItem(key);
    if (stored === null) return null;
    const raw = JSON.parse(stored);
    if (!raw || !reviewTeamName(raw.name).ok || !reviewBadge(raw.badge) ||
        typeof raw.requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(raw.requestId))
      throw new Error("FARM_TERRACE_TEAM_JOURNAL_INVALID");
    return raw;
  }

  async function teamNameApplication(name?:string,id?:string): Promise<{status:"none"|"pending"|"approved"|"rejected";name?:string}> {
    if(normalizedApiBase.origin !== browserOrigin) throw new Error("FARM_TERRACE_TEAM_SAME_ORIGIN_REQUIRED");
    if(name!==undefined&&(!reviewTeamName(name).ok||typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id)))
      throw new Error("INVALID_FARM_TEAM_NAME_REQUEST");
    const token=await session();
    const raw=await decode<{status?:unknown;name?:unknown}>(await timedFetch("farm/v2/terrace/team/name-application",{
      method:name===undefined?"GET":"POST",headers:{...authHeader(token),...(name===undefined?{}:{"content-type":"application/json","x-request-id":id!})},
      ...(name===undefined?{}:{body:JSON.stringify({name})}), cache:"no-store",redirect:"error",signal:AbortSignal.timeout(60_000),
    }));
    if(raw?.status==="none") return {status:"none"};
    if(raw?.status!=="pending"&&raw?.status!=="approved"&&raw?.status!=="rejected")throw new Error("FARM_TEAM_NAME_RECEIPT_INVALID");
    const reviewed=reviewTeamName(raw.name);
    if(!reviewed.ok)throw new Error("FARM_TEAM_NAME_RECEIPT_INVALID");
    return {status:raw.status,name:reviewed.name};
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
      teamUserId = result.userId;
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
  async function pendingChest():Promise<FarmTerraceChestCommand|null>{
    if(normalizedApiBase.origin!==browserOrigin) throw Error("FARM_CHEST_SAME_ORIGIN_REQUIRED");
    await session();
    const entries=[...pendingRequests.entries()].flatMap(([key,id])=>{const [path,body]=JSON.parse(key);return path===CHEST_PATH?[{...body,id}]:[];});
    if(entries.length>1 || (entries.length===1 && !validChestCommand(entries[0]))) throw Error("FARM_CHEST_PENDING_CONFLICT");
    return entries[0]??null;
  }
  async function request<T>(
    path: string,
    method: "GET" | "POST",
    body?: unknown,
    resumeFromState = false,
    originalRequestId?: string,
    recoverySignal?: AbortSignal,
  ): Promise<T> {
    const token = resumeFromState ? "cookie-session" : await session();
    // Response negotiation must not change durable operation identity: a
    // pending purchase from the older client must keep its original key.
    const upgradeBody = path === "farm/v2/consumables/planter-upgrade"
      ? body as {itemId:PlanterUpgradeItem;potId:string} : undefined;
    // A previously unacknowledged old Mystic request keeps its original ID.
    const terraceTap = method==="POST" && path==="farm/v2/terrace/grid/tap";
    const terraceJoin = method==="POST" && path==="farm/v2/terrace/team/join";
    const terraceEvent = method==="POST" && path===TERRACE_664_EVENT_PATH;
    const autoMutation=method==="POST" && [AUTO_PURCHASE,AUTO_TOGGLE].includes(path);
    const chest = method==="POST" && path===CHEST_PATH;
    const terraceShop=method==="POST" && (path==="farm/v2/terrace/fruit-shop" || path==="farm/v2/terrace/treasure-display");
    const terraceTalisman = method==="POST" && (path==="farm/v2/terrace/grid/talisman" || path==="farm/v2/terrace/grid/talisman/damage");
    const terraceGonggong=method==="POST" && path==="farm/v2/terrace/grid/gonggong";
    const teamBenefit=method==="POST" && isBenefitPath(path);
    const benefitIntent=teamBenefit?parseBenefitIntent(path,body):null;
    const terraceBody = benefitIntent ? benefitIntent.body : (terraceTap || terraceEvent || terraceTalisman || terraceGonggong) && body && typeof body==="object" && !Array.isArray(body) ? Object.fromEntries(Object.entries(body).filter(([key])=>key!=="requestId")) : body;
    const operation = upgradeBody?.itemId==="mystic_upgrade"
      ? JSON.stringify(["farm/v2/consumables/mystic-pot",{potId:upgradeBody.potId}])
      : JSON.stringify([path.replace(/\?snapshot=1$/, ""), terraceBody]);
    if(terraceShop){
      for(const key of pendingRequests.keys()) if(JSON.parse(key)[0]===path&&key!==operation) throw Error("FARM_TERRACE_SHOP_PENDING");
    }
    if(teamBenefit){
      if(normalizedApiBase.origin!==browserOrigin)throw Error("TEAM_BENEFIT_SAME_ORIGIN_REQUIRED");
      for(const key of pendingRequests.keys())if(isBenefitPath(JSON.parse(key)[0])&&key!==operation)throw Error("TEAM_BENEFIT_PENDING");
    }
    if(terraceGonggong){
      const command=terraceBody as {scope:unknown};
      if(!command||Object.keys(command).length!==1)throw Error("INVALID_GONGGONG_COMMAND");
      parseGonggongScope(command.scope);
      for(const key of pendingRequests.keys())if(JSON.parse(key)[0]===path&&key!==operation)throw Error("FARM_GONGGONG_PENDING");
    }
    const talismanIntent=terraceTalisman?parseTerraceTalismanIntent(terraceBody):null;
    if(talismanIntent) {
      for(const pendingKey of pendingRequests.keys()){
        const [priorPath]=JSON.parse(pendingKey) as [string,unknown];
        if(priorPath.startsWith("farm/v2/terrace/grid/talisman") && pendingKey!==operation) throw new Error("FARM_TALISMAN_PENDING");
      }
    }
    if(chest){
      const c=body as FarmTerraceChestCommand;
      if(!validChestCommand({...c,id:originalRequestId}))throw Error("FARM_CHEST_INPUT");
      for(const key of pendingRequests.keys()){if(JSON.parse(key)[0]===CHEST_PATH && key!==operation)throw Error("FARM_CHEST_PENDING");}
    }
    if (terraceEvent) {
      parseTerraceEventIntent(terraceBody);
      // A different environment must not create a second interaction while
      // the previous receipt is unknown, even after reloading the same actor.
      for (const pendingKey of pendingRequests.keys()) {
        const [priorPath] = JSON.parse(pendingKey) as [string,unknown];
        if (priorPath===TERRACE_664_EVENT_PATH && pendingKey!==operation) throw new Error("FARM_TERRACE_EVENT_PENDING");
      }
    }
    if(autoMutation) {
      if(normalizedApiBase.origin!==browserOrigin)throw Error("FARM_AUTO_SAME_ORIGIN_REQUIRED");
      for(const prior of pendingRequests.keys()){
        const [priorPath]=JSON.parse(prior) as [string,unknown];
        if([AUTO_PURCHASE,AUTO_TOGGLE].includes(priorPath)&&prior!==operation)throw Error("FARM_AUTO_PENDING");
      }
    }
    if (originalRequestId && (!/^[A-Za-z0-9._:-]{1,120}$/.test(originalRequestId) || (pendingRequests.has(operation) && pendingRequests.get(operation) !== originalRequestId))) throw new Error("FARM_SEED_RECOVERY_CONFLICT");
    const requestId =
      method === "POST"
        ? (originalRequestId ?? pendingRequests.get(operation) ?? crypto.randomUUID())
        : undefined;
    // The voucher RPC requires the same durable ID in the body and header.
    // Keep the ID out of the operation key so retries can find it.
    const voucherGrade = path === RANDOM_YELLOW_POT_REDEMPTION ? "黃"
      : path === RANDOM_EARTH_POT_REDEMPTION ? "地" : undefined;
    const donation = path === "farm/v2/merit" && (body as { kind?: string } | undefined)?.kind === "donateMerit"
      ? body as { kind: "donateMerit"; amount: number } : undefined;
    const requestBody = autoMutation && requestId ? {...(body as object),requestId} : voucherGrade && requestId
      ? { requestId } : donation && requestId ? { ...donation, requestId } : (terraceTap || terraceEvent || terraceTalisman || terraceGonggong || teamBenefit) && requestId ? {...(terraceBody as object),requestId} : chest && requestId ? {...(body as object),id:requestId} : body;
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
          signal: recoverySignal ?? AbortSignal.timeout(60_000),
        });
        if (terraceEvent && response.status===409) {
          const refusal=await response.clone().json().catch(()=>null);
          if (refusal?.error==="FARM_TERRACE_EVENT_NOT_AVAILABLE" &&
              ["daily_limit","weekly_closed","wrong_layer"].includes(refusal.status)) {
            const result={status:refusal.status};
            parseTerraceEventOutcome(result);
            pendingRequests.delete(operation);
            savePendingRequests();
            return result as T;
          }
        }
        if(autoMutation && response.status===409){
          const raw=await response.clone().json().catch(()=>null);
          const receipt=parseAutoReceipt(raw,path,requestId!,path===AUTO_TOGGLE?parseAutoToggle(body):undefined);
          pendingRequests.delete(operation);savePendingRequests();return receipt as T;
        }
        if(talismanIntent && response.status===409) {
          const refusal=await response.clone().json().catch(()=>null);
          if(typeof refusal?.status==="string" && refusal.status!=="ok") {
            const result={status:refusal.status};
            parseTerraceTalismanReceipt(result,talismanIntent);
            pendingRequests.delete(operation);savePendingRequests();return result as T;
          }
        }
        if(benefitIntent && response.status===409){
          const receipt=parseBenefitReceipt(await response.clone().json(),benefitIntent,requestId!);
          pendingRequests.delete(operation);savePendingRequests();return receipt as T;
        }
        if(terraceGonggong && response.status===409){
          const refusal=await response.clone().json().catch(()=>null);
          if(refusal?.status==="closed"||refusal?.status==="daily_limit"){
            const result={status:refusal.status};
            parseNativeGonggongReceipt(result);
            pendingRequests.delete(operation);savePendingRequests();return result as T;
          }
        }
        const result = await decode<T>(response);
        if (method==="POST" && requestId && (path==="farm/v2/terrace/fruit-shop" || path==="farm/v2/terrace/treasure-display")) assertTerraceShopReceipt(path,requestBody,requestId,result);
        if(benefitIntent)parseBenefitReceipt(result,benefitIntent,requestId!);
        if(terraceGonggong)parseNativeGonggongReceipt(result);
        if(talismanIntent) parseTerraceTalismanReceipt(result,talismanIntent);
        if(autoMutation)parseAutoReceipt(result,path,requestId!,path===AUTO_TOGGLE?parseAutoToggle(body):undefined);
        if (terraceEvent) parseTerraceEventOutcome(result);
        if(method==="POST"&&path==="farm/v2/workshop"&&(body as {kind?:string}|undefined)?.kind==="plantMountain"){
          const receipt=result as {status?:unknown;kind?:unknown;requestId?:unknown;species?:unknown}|null;
          if(receipt?.status!=="committed"||receipt.kind!=="plantMountain"||receipt.requestId!==requestId||
             receipt.species!==(body as {species?:unknown}).species)throw Error("MOUNTAIN_PLANT_UNCONFIRMED");
        }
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
        if(chest && !validChestReceipt(result,(body as FarmTerraceChestCommand).mode))throw Error("INVALID_CHEST_RECEIPT");
        if ((terraceTap || terraceJoin) && !terrace664TerminalReceipt(result)) return result;
        pendingRequests.delete(operation);
        savePendingRequests();
        // Invalidation only: the parent reads its existing authoritative wallet;
        // never publish an amount or treat a request as proof of a credit.
        // Transfer and merit donation already emit the same signal at their confirmed UI boundary.
        if (method === "POST" && path !== "farm/v2/wallet/transfer" && path !== "farm/v2/merit" && typeof window !== "undefined" && window.parent !== window) {
          try { window.parent.postMessage({type:"qiankun-farm-v2:wallet-updated"},window.location.origin); } catch { /* Never change a settled transaction outcome. */ }
        }
        return result;
      } catch (error) {
        const retryable =
          error instanceof TypeError ||
          (error instanceof Error &&
            ["TimeoutError", "AbortError"].includes(error.name)) ||
          (error instanceof FarmV2ApiError &&
            [502, 503, 504].includes(error.status));
        if (
          !autoMutation && !terraceTalisman && !terraceGonggong && !teamBenefit && error instanceof FarmV2ApiError &&
          (!terraceShop || terraceShopRefusal(error.code)) &&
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
        // Only reads may retry automatically.
        // Unconfirmed writes retain their ID for receipt checking or explicit retry.
        if (method === "POST" || recoverySignal || !retryable || attempt >= 1) throw error;
      }
    }
  }

  async function pendingTeamBenefit():Promise<BenefitIntent|null>{
    await session();const entries=[...pendingRequests.keys()].flatMap(k=>{const [path,body]=JSON.parse(k) as [string,unknown];return isBenefitPath(path)?[parseBenefitIntent(path,body)]:[];});
    if(entries.length>1)throw Error("TEAM_BENEFIT_PENDING_CONFLICT");return entries[0]??null;
  }
  async function pendingTerraceGonggong():Promise<TerraceMutationScope|null>{
    await session();
    const entries=[...pendingRequests.keys()].flatMap(key=>{
      const [path,body]=JSON.parse(key) as [string,{scope:unknown}];
      return path==="farm/v2/terrace/grid/gonggong"?[parseGonggongScope(body.scope)]:[];
    });
    if(entries.length>1)throw Error("FARM_GONGGONG_PENDING_CONFLICT");
    return entries[0]??null;
  }
  async function pendingTerraceTalisman():Promise<TerraceTalismanIntent|null>{
    await session();
    const entries=[...pendingRequests.keys()].flatMap(key=>{
      const [path,body]=JSON.parse(key) as [string,unknown];
      return path.startsWith("farm/v2/terrace/grid/talisman")?[parseTerraceTalismanIntent(body)]:[];
    });
    if(entries.length>1) throw new Error("FARM_TALISMAN_PENDING_CONFLICT");
    return entries[0]??null;
  }
  async function pendingTerraceEvent():Promise<TerraceEventIntent|null> {
    await session();
    const entries=[...pendingRequests.keys()].flatMap(key=>{
      const [path,body]=JSON.parse(key) as [string,unknown];
      return path===TERRACE_664_EVENT_PATH ? [parseTerraceEventIntent(body)] : [];
    });
    if(entries.length>1) throw new Error("FARM_TERRACE_EVENT_PENDING_CONFLICT");
    return entries[0]??null;
  }

  function pendingMountainJournal():{species:number;requestId:string}[]{
    return [...pendingRequests.entries()].flatMap(([key,requestId])=>{
      const [path,body]=JSON.parse(key) as [string,{kind?:unknown;species?:unknown}|null];
      return path==="farm/v2/workshop"&&body?.kind==="plantMountain"&&typeof body.species==="number"&&Number.isInteger(body.species)&&body.species>=1&&body.species<=6
        ? [{species:body.species,requestId}]:[];
    });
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
    terraceAutoHunt: {
      status: async (scope:AutoScope) => parseAutoState(await request<unknown>(AUTO_TOGGLE+"?"+new URLSearchParams(scope),"GET"),scope),
      pending:async ():Promise<AutoIntent|null>=>{
        await session();
        const entries:AutoIntent[]=[];
        for(const key of pendingRequests.keys()){
          const [path,body]=JSON.parse(key) as [string,unknown];
          if(path===AUTO_PURCHASE)entries.push({path:AUTO_PURCHASE});
          if(path===AUTO_TOGGLE)entries.push({path:AUTO_TOGGLE,body:parseAutoToggle(body)});
        }
        if(entries.length>1)throw Error("FARM_AUTO_PENDING_CONFLICT");return entries[0]??null;
      },
      purchase:()=>request<{status:string}>(AUTO_PURCHASE,"POST",{}),
      toggle:(intent:AutoToggle)=>request<{status:string}>(AUTO_TOGGLE,"POST",parseAutoToggle(intent)),
    },
    terraceTeamBenefits:{
      readRandom:async()=>{if(normalizedApiBase.origin!==browserOrigin)throw Error("TEAM_BENEFIT_SAME_ORIGIN_REQUIRED");return parseRandomStatus(await request<unknown>(BENEFIT_OPT,"GET"));},
      readDeed:async()=>{if(normalizedApiBase.origin!==browserOrigin)throw Error("TEAM_BENEFIT_SAME_ORIGIN_REQUIRED");return parseDeedStatus(await request<unknown>(BENEFIT_DEED_READ,"GET"));},
      pending:pendingTeamBenefit,
      commit:async(intent:BenefitIntent)=>{const command=parseBenefitIntent(intent.path,intent.body);return request<BenefitReceipt>(command.path,"POST",command.body);},
    },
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
      pending: () => mountainWorkshopOpen ? pendingMountainJournal() : [],
      commit: (species:number,requestId:string) => {
        if(!mountainWorkshopOpen)throw Error("MOUNTAIN_PLANT_CLOSED");
        if(!Number.isInteger(species)||species<1||species>6)throw Error("MOUNTAIN_INPUT");
        const pending=pendingMountainJournal();
        if(pending.length>0&&(pending.length!==1||pending[0]!.species!==species||pending[0]!.requestId!==requestId))
          throw Error("MOUNTAIN_PRIOR_AUTHORITY_UNCONFIRMED");
        if([...pendingRequests.keys()].some(k=>JSON.parse(k)[0]==="farm/v2/mountain/plant"))
          throw Error("MOUNTAIN_PRIOR_AUTHORITY_UNCONFIRMED");
        return request<unknown>("farm/v2/workshop","POST",{kind:"plantMountain",species},false,requestId);
      },
    },
    terraceChestTransport: {
      pending:pendingChest,
      read:async()=>{if(normalizedApiBase.origin!==browserOrigin)throw Error("FARM_CHEST_SAME_ORIGIN_REQUIRED");return request<unknown>(CHEST_PATH,"GET");},
      open:async(c:FarmTerraceChestCommand)=>{if(!validChestCommand(c))throw Error("FARM_CHEST_INPUT");const prior=await pendingChest();if(prior && (prior.id!==c.id || prior.tier!==c.tier || prior.mode!==c.mode))throw Error("FARM_CHEST_PENDING");return request<unknown>(CHEST_PATH,"POST",{tier:c.tier,mode:c.mode},false,c.id);},
    },
    terraceManualGrid: terrace664Transport((path,method,body,requestId) => request<unknown>(path,method,body,false,["farm/v2/terrace/grid/tap","farm/v2/terrace/team/join",TERRACE_664_EVENT_PATH,"farm/v2/terrace/grid/talisman","farm/v2/terrace/grid/talisman/damage","farm/v2/terrace/grid/gonggong"].includes(path) ? undefined : requestId), () => crypto.randomUUID(), undefined, pendingTerraceEvent,pendingTerraceTalisman,pendingTerraceGonggong),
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
    readHallCapabilities: async () => {
      const flags=await request<{merit?:boolean;rankRead?:boolean;terrace?:{fruitShop?:boolean;treasureDisplay?:boolean;teamCreate?:boolean;teamNameApplication?:boolean;manualGrid?:boolean;teamJoin?:boolean;eventLive?:boolean;chestLive?:boolean;autoHuntLive?:boolean;boardsLive?:boolean;breakMedalsLive?:boolean;randomMatchLive?:boolean;nameDeedLive?:boolean;talismanLive?:boolean;gonggongLive?:boolean}}>("farm/v2/capabilities","GET");
      return {...flags, fruitShop:normalizedApiBase.origin===browserOrigin&&flags.terrace?.fruitShop===true, treasureDisplay:normalizedApiBase.origin===browserOrigin&&flags.terrace?.treasureDisplay===true, breakMedalsLive:normalizedApiBase.origin===browserOrigin && flags.terrace?.breakMedalsLive===true, boardsLive:normalizedApiBase.origin===browserOrigin && flags.terrace?.boardsLive===true, randomMatchLive:normalizedApiBase.origin===browserOrigin&&flags.terrace?.randomMatchLive===true, nameDeedLive:normalizedApiBase.origin===browserOrigin&&flags.terrace?.nameDeedLive===true, gonggongLive:normalizedApiBase.origin===browserOrigin&&flags.terrace?.gonggongLive===true, talismanLive:normalizedApiBase.origin===browserOrigin&&flags.terrace?.talismanLive===true, autoHuntLive:normalizedApiBase.origin===browserOrigin && flags.terrace?.autoHuntLive===true, chestLive:normalizedApiBase.origin===browserOrigin && flags.terrace?.chestLive===true, eventLive:normalizedApiBase.origin===browserOrigin && flags.terrace?.eventLive===true, manualGrid: normalizedApiBase.origin === browserOrigin && flags.terrace?.manualGrid === true, teamCreate: normalizedApiBase.origin === browserOrigin && flags.terrace?.teamCreate === true, teamNameApplication:normalizedApiBase.origin===browserOrigin&&flags.terrace?.teamNameApplication===true, teamJoin:normalizedApiBase.origin===browserOrigin&&flags.terrace?.teamJoin===true};
    },

    terraceTeamNameApplication: {
      read: () => teamNameApplication(),
      submit: (name:string,id:string) => teamNameApplication(name,id),
    },
    terraceTeamCreate: {
      pending: async () => {
        const key = await teamJournalKey();
        return readTeamIntent(key);
      },
      create: async (name: string, badge: number) => {
        const key = await teamJournalKey();
        const token = await session();
        const prior = readTeamIntent(key);
        if (prior && (prior.name !== name || prior.badge !== badge))
          throw new Error("FARM_TERRACE_CREATE_PENDING_INTENT");
        const intent = prior ?? { name, badge, requestId: crypto.randomUUID() };
        sessionStorage.setItem(key, JSON.stringify(intent));
        const response = await timedFetch(teamCreatePath, {
          method: "POST", headers: { ...authHeader(token), "content-type": "application/json", "x-request-id": intent.requestId },
          body: JSON.stringify({ name, badge }), cache: "no-store", redirect: "error",
          signal: AbortSignal.timeout(60_000),
        });
        if (response.status === 409) {
          const raw = await response.clone().json().catch(() => null);
          if (raw?.error === "FARM_TERRACE_TEAM_CREATE_NOT_AVAILABLE" && isTeamCreateDefiniteConflict(raw.status)) {
            sessionStorage.removeItem(key);
            return interpretCreateResult({status: raw.status});
          }
        }
        const result = interpretCreateResult(await decode<unknown>(response));
        if (result.ok) sessionStorage.removeItem(key);
        return result;
      },
    },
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
    releasedFriendBatch: journalReleasedFriendBatch(makeReleasedFriendBatchTransport(async (path, method, requestId) => {
      const token = await session();
      return timedFetch(path, {
        method, headers: { ...authHeader(token), "x-request-id": requestId,
          ...(method === "POST" ? {"content-type":"application/json"} : {}) },
        ...(method === "POST" ? {body:"{}"} : {}),
        credentials:"same-origin", redirect:"error", cache:"no-store",
        signal:AbortSignal.timeout(15_000),
      });
    }),async kind=>{
      // Use the verified owner of the existing request journal. Persist only
      // a random request ID, never the session or player assets.
      if (normalizedApiBase.origin !== browserOrigin) throw new Error("FARM_FRIEND_BATCH_ORIGIN_MISMATCH");
      await session();
      if (!pendingOwner) throw new Error("FARM_FRIEND_BATCH_SIGN_IN_REQUIRED");
      return "farm-v2:released-friend-batch:"+normalizedApiBase.toString()+":"+pendingOwner+":"+kind;
    }, {
      getItem:key=>sessionStorage.getItem(key),
      setItem:(key,value)=>sessionStorage.setItem(key,value),
      removeItem:key=>sessionStorage.removeItem(key),
    },()=>crypto.randomUUID()),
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
    recoverState: () => recoverFarmConnection(async signal => {
      if (revoked || !browserOrigin || normalizedApiBase.origin !== browserOrigin) throw new Error("AUTH_REQUIRED");
      const response = await fetch(new URL("/api/apps/qiankun-futian/launch?farmV2=1", browserOrigin), {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
      });
      if (response.status !== 204) throw new Error("FARM_SESSION_RECOVERY_FAILED");
    }, async signal => {
      // Only an authoritative GET follows renewal. Never replay an uncertain write.
      const state = await request<FarmV2State>("farm/v2/state", "GET", undefined, true, undefined, signal);
      if (typeof state?.player?.userId !== "string" || !state.player.userId.trim() ||
          (pendingOwner !== null && pendingOwner !== state.player.userId))
        throw new Error("INVALID_FARM_RECOVERY_IDENTITY");
      restorePendingRequests(state.player.userId);
      browserResume = true;
      sessionPromise = Promise.resolve("cookie-session");
      return state;
    }),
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

