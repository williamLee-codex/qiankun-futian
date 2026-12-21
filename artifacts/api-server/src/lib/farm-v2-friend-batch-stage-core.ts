import { farmV2PlatformFetch } from "./farm-v2-platform-fetch";
import { farmV2OperationBridgeHeaders, farmV2PlatformConnection } from "./farm-v2-platform";
import { verifiedOneClickCoreRoster } from "./farm-v2-friend-one-click-roster";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const session = /^fvs1\.[A-Za-z0-9_-]{43}$/;
const unavailable = () => new Error("FRIEND_DAILY_LIMIT_UNVERIFIED");
const record = (x: unknown) => x !== null && typeof x === "object" && !Array.isArray(x)
  ? x as Record<string,unknown> : null;

function readRosterIds(value: unknown, actor: string): string[] {
  const row = record(value);
  if (!row || Object.keys(row).length !== 1 || !Array.isArray(row.friends) || row.friends.length > 512)
    throw unavailable();
  const ids = new Set<string>();
  for (const value of row.friends) {
    const friend = record(value), id = friend?.id;
    if (!friend || Object.keys(friend).length !== 1 || typeof id !== "string" ||
        !uuid.test(id) || id === actor || ids.has(id)) throw unavailable();
    ids.add(id);
  }
  return [...ids].sort();
}

type Dependencies = {
  authenticate: () => Promise<unknown>;
  readRoster: () => Promise<unknown>;
  readTarget: (id: string) => Promise<unknown>;
};

/** Checked-in Core 0131 returns a complete active mutual ID set, plus separately
 * projected qualification under the same token. This is a read adapter only:
 * the snapshot cannot authorize mutations; the child still requires two permits.
 */
export async function verifyFriendBatchStageRoster(actor: string, deps: Dependencies) {
  if (!uuid.test(actor)) throw unavailable();
  const identity = record(await deps.authenticate());
  if (identity?.userId !== actor || identity.appId !== "qiankun-futian") throw unavailable();
  const ids = readRosterIds(await deps.readRoster(), actor);
  const friends: {id: string; farmerEligible: boolean}[] = [];
  for (let i = 0; i < ids.length; i += 5) {
    const batch = await Promise.all(ids.slice(i,i+5).map(async id => {
      const result = record(await deps.readTarget(id));
      const paid = result?.targetPaidCrystals;
      if (!result || Object.keys(result).length !== 2 || result.allowed !== true ||
          typeof paid !== "number" || !Number.isSafeInteger(paid) || paid < 0 || paid > 2147483647)
        throw unavailable();
      return { id, farmerEligible: paid >= 999 };
    }));
    friends.push(...batch);
  }
  // Membership changes must invalidate the entire plan, not silently lower the count.
  const latest = readRosterIds(await deps.readRoster(), actor);
  if (ids.length !== latest.length || ids.some((id,i) => id !== latest[i])) throw unavailable();
  const projection = { allowed: true, ownerId: actor, friends };
  verifiedOneClickCoreRoster(projection, actor);
  return projection;
}

/** Default-off, private staging adapter. Supports only verified Farm sessions,
 * not direct HTTP request bodies, client roster assertions or legacy credentials.
 */
function stageCoreReads(input: {actorId: string; launchToken: string}, env: Record<string,string|undefined>) {
  if (env.FARM_V2_FRIEND_BATCH_CORE_STAGING !== "1" || env.NODE_ENV !== "test") throw unavailable();
  const { actorId, launchToken } = input;
  if (!uuid.test(actorId) || !session.test(launchToken)) throw unavailable();
  const { base, secret, sessionSecret, sessionSecretHeader } = farmV2PlatformConnection();
  if (!sessionSecret || sessionSecretHeader !== "x-farm-v2-shared-secret" ||
      base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw unavailable();
  const total = AbortSignal.timeout(12000);
  async function call(path: string, headers: Record<string,string>, payload: unknown) {
    const response = await farmV2PlatformFetch(new URL(path,base), {
      method: "POST", headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload), redirect: "error", cache: "no-store",
      signal: AbortSignal.any([total,AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw unavailable();
    return response.json().catch(() => { throw unavailable(); });
  }
  const friendPath = "/api/replit/farm-v2/friends";
  const operationHeaders = farmV2OperationBridgeHeaders(launchToken,secret);
  return {
    authenticate: () => call("/api/replit/farm-v2/identity",
      { [sessionSecretHeader]: sessionSecret }, { launchToken, farmV2: true }),
    readRoster: () => call(friendPath, operationHeaders,{ launchToken }),
    readTarget: (targetId: string) => call(friendPath, operationHeaders,{ launchToken,targetId }),
  };
}

export async function assertFriendBatchStageCoreActor(input: {actorId: string; launchToken: string}, env = process.env) {
  const identity = record(await stageCoreReads(input,env).authenticate());
  if (identity?.userId !== input.actorId || identity.appId !== "qiankun-futian") throw unavailable();
}

export async function readFriendBatchStageCoreRoster(input: {actorId: string; launchToken: string}, env = process.env) {
  return verifyFriendBatchStageRoster(input.actorId, stageCoreReads(input,env));
}
