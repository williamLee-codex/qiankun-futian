const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const launch = /^fvs1\.[A-Za-z0-9_-]{43}$/;
const closed = () => new Error("FARM_FRIEND_BATCH_DISABLED");
const pending = () => new Error("FARM_FRIEND_BATCH_RECOVERY_REQUIRED");
const farmDay = (n) => Math.floor((n + 10_800_000) / 86_400_000) * 86_400_000 - 10_800_000;
const keys = ["actorId", "targetId", "parentId", "requestId", "kind", "dayStart", "operationId", "targetOperationId"];
function exact(record, expected) {
  return record && Object.entries(expected).every(([key, value]) => record[key] === value);
}
function receipt(value, kind) {
  const ids = value?.landIds;
  if (value?.oneClick !== true || typeof value.successful !== "boolean" || !Array.isArray(ids) ||
      value.successful !== (ids.length > 0) || ids.length > (kind === "ASSIST" ? 5 : 2) ||
      new Set(ids).size !== ids.length || ids.some(n => !Number.isInteger(n) || n < (kind === "ASSIST" ? 1 : 2) || n > 5)) {
    throw pending();
  }
  return { successful: value.successful, landIds: [...ids] };
}

/**
 * Unmounted binding for the existing batch planner's two child ports.
 * All ports are server-wired; never populate them from a request. The runtime
 * attestation must cover the real Core/Farm deployment pair and restricted DB
 * RPCs. registerHeldChild claims one exact durable pair or reports a conflict;
 * native commit validates persisted witness, deadline and permits under the
 * same DB transaction that writes assets and the receipt. No pair-only fallback.
 * An uncertain start is reconciled by the trusted operator, not by a retry.
 */
export async function bindProductionFriendBatchChild(input, ports) {
  const { actorId, launchToken, requestId: parentId, kind } = input;
  if (![actorId, parentId].every(x => typeof x === "string" && uuid.test(x)) ||
      typeof launchToken !== "string" || !launch.test(launchToken) || !["ASSIST", "BORROW"].includes(kind) ||
      !ports || !["verifyRuntime", "verifyCoreLaunch", "deriveChildId", "readPair", "registerHeldChild",
        "beginRosterHeldChild", "verifyAndPersistHeldGrant", "runAssetTransaction", "settleHeldChild",
        "recordCommittedEnd"].every(key => typeof ports[key] === "function")) throw closed();
  async function assertScope() {
    if (await ports.verifyRuntime() !== true) throw closed();
    const session = await ports.verifyCoreLaunch(launchToken);
    if (session?.appId !== "qiankun-futian" || session.actorId !== actorId) throw closed();
  }
  await assertScope();

  function scope(a) {
    if (a?.actorId !== actorId || typeof a.targetId !== "string" || !uuid.test(a.targetId) || a.targetId === actorId ||
        typeof a.requestId !== "string" || !uuid.test(a.requestId) ||
        !Number.isSafeInteger(a.expectedFarmDayStart) || a.expectedFarmDayStart < 0 ||
        farmDay(a.expectedFarmDayStart) !== a.expectedFarmDayStart ||
        a.requestId !== ports.deriveChildId(actorId, parentId, a.targetId, kind)) throw closed();
    return Object.freeze({ actorId, targetId:a.targetId, parentId,
      requestId:"farm-"+kind.toLowerCase()+"-all:"+a.expectedFarmDayStart+":"+a.requestId,
      kind, dayStart:a.expectedFarmDayStart });
  }
  function requirePair(row, base) {
    if (!exact(row, base) || typeof row.operationId !== "string" || !uuid.test(row.operationId) ||
        typeof row.targetOperationId !== "string" || !uuid.test(row.targetOperationId) ||
        row.operationId === row.targetOperationId) throw pending();
    return Object.freeze(Object.fromEntries(keys.map(key => [key,row[key]])));
  }

  async function readCommitted(base) {
    const row = await ports.readPair(base);
    if (row === null) return null;
    const pair = requirePair(row,base);
    // Pending/fenced-without-receipt pairs never grant a second attempt. The
    // native operator fence/recovery path owns ambiguous or aborted claims.
    if (row.state !== "COMMITTED" || typeof row.coreSettled !== "boolean") throw pending();
    const result = receipt(row.receipt,kind);
    if (!row.coreSettled) {
      if (row.durableFinalized !== true) throw pending();
      const ack = await ports.settleHeldChild(pair,launchToken);
      if (!exact(ack,pair) || ack.settled !== true ||
          await ports.recordCommittedEnd(pair) !== true) throw pending();
    }
    return result;
  }

  return Object.freeze({
    async readChildReceipt(action) {
      await assertScope();
      return readCommitted(scope(action));
    },
    async mutateHeldChild(action,loadRoster) {
      await assertScope();
      const base = scope(action);
      const prior = await readCommitted(base);
      if (prior) return prior;
      if (farmDay(Date.now()) !== base.dayStart) throw new Error("BORROW_ALL_FARM_DAY_ROLLED");
      if (typeof loadRoster !== "function") throw closed();
      // Only the creator of the durable pair may issue a new Core BEGIN.
      try {
        const registered = await ports.registerHeldChild(base);
        const pair = requirePair(registered,base);
        if (registered.created !== true) throw pending();
        const raw = await ports.beginRosterHeldChild(pair,launchToken);
        const held = await ports.verifyAndPersistHeldGrant(pair,raw);
        if (!exact(held,pair) || held.persisted !== true || !Number.isSafeInteger(held.expiresAt) ||
            held.expiresAt <= Date.now()) throw pending();
        await ports.runAssetTransaction(pair,loadRoster);
        const saved = await readCommitted(base);
        if (!saved) throw pending();
        return saved;
      } catch {
        // Registration may be durable even on a missing or rejected response.
        // Never expose a business skip or guess a no-escrow disposition here.
        throw pending();
      }
    },
  });
}
