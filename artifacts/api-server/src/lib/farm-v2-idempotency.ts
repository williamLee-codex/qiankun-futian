import { localCoinsEnabled, localCoinTransaction } from "./farm-v2-local-coins";
import { assertFarmAuthorityFence } from "./farm-v2-authority-context";
import { and, eq, sql } from "drizzle-orm";
import { db, farmV2MutationTable, farmV2PlayerStateTable } from "@workspace/db";
import { journalDb } from "./farm-v2-wallet-saga";
import { planBlocksAction } from "./farm-v2-asset-scope";
import {isCandidateFriendDatabase,type CandidateFriendDatabase} from "./farm-v2-friend-candidate-db";

export type FarmV2MutationReceiptProtocol<T> = Readonly<{
  encode: (value: T, acquireOrderingFence: () => Promise<unknown>) => Promise<unknown>;
  decode: (stored: T) => T;
}>;

export async function runFarmV2IdempotentMutation<T>(input: {
  requestId: string;
  userId: string;
  action: string;
  participantUserIds?: string[];
  execute: (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ) => Promise<T>;
  /** For Core-derived state reconciliation only: refresh a completed request. */
  refreshCompleted?: boolean;
  recover?: (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ) => Promise<T>;
  isPermanentRecoveryError?: (error: unknown) => boolean;
  /** Persist the wallet reservation before crossing the Core network boundary. */
  durableWallet?: boolean;
  /** Optional trusted completion/replay codec. Never inferred from environment or requests. */
  receiptProtocol?: FarmV2MutationReceiptProtocol<T>;
}, scoped?: CandidateFriendDatabase): Promise<T> {
  if (scoped !== undefined && (!isCandidateFriendDatabase(scoped) ||
      !/^FRIEND:(BORROW|ASSIST):[0-9a-f-]{36}:AUTO$/.test(input.action) ||
      input.durableWallet || input.recover || input.refreshCompleted || input.receiptProtocol))
    throw new Error("FARM_FRIEND_ISOLATED_DATABASE_REQUIRED");
  const mutationDb = scoped === undefined ? db : scoped.db;
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(input.requestId))
    throw new Error("REQUEST_ID_REQUIRED");
  if (!input.userId.trim()) throw new Error("ACTOR_UID_REQUIRED");

  if (input.durableWallet) {
    await db
      .insert(farmV2MutationTable)
      .values({
        requestId: input.requestId,
        userId: input.userId,
        action: input.action,
        response: null,
      })
      .onConflictDoNothing();
  }

  const ownerIds = [
    ...new Set([input.userId, ...(input.participantUserIds ?? [])]),
  ].sort();
  return mutationDb.transaction(async (tx) => {
    await assertFarmAuthorityFence(tx);
    const acquireReceiptOrderingFence = () =>
      tx.execute(sql`select pg_advisory_xact_lock_shared(1712211002,17408)`);
    // Serialize retries for the same user/request pair before probing the
    // mutation table. This closes the concurrent first-request race without
    // serializing unrelated Farm V2 mutations.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${input.userId + ":" + input.requestId}, 0))`,
    );

    // Reserve workshop inputs across a lost Core response. Every mutation locks
    // the owner first, so another operation cannot consume reserved assets.
    for (const ownerId of ownerIds) {
      await tx
        .select({ userId: farmV2PlayerStateTable.userId })
        .from(farmV2PlayerStateTable)
        .where(eq(farmV2PlayerStateTable.userId, ownerId))
        .for("update");
      const reservations = await tx.execute(
        sql`SELECT action, wallet_transaction->'assetPlan' AS plan FROM farm_v2_mutation WHERE user_id=${ownerId} AND NOT(user_id=${input.userId} AND request_id=${input.requestId}) AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING') AND wallet_transaction->'assetPlan' IS NOT NULL LIMIT 20`,
      );
      // Only the stored assets an unfinished plan actually changes may block a
      // new mutation. A stuck synthesis must not stop sowing, harvesting or seed
      // purchases, and it must not be silenced by unrelated asset writes either.
      if (
        (reservations.rows as { action: string; plan: unknown }[]).some((row) =>
          planBlocksAction(row.plan, row.action, input.action),
        )
      )
        throw new Error("WORKSHOP_RECOVERY_REQUIRED");
    }

    const [existing] = await tx
      .select()
      .from(farmV2MutationTable)
      .where(
        and(
          eq(farmV2MutationTable.requestId, input.requestId),
          eq(farmV2MutationTable.userId, input.userId),
        ),
      )
      .limit(1);

    if (existing) {
      if (existing.action !== input.action)
        throw new Error("REQUEST_ID_ACTION_MISMATCH");
      if (
        existing.transactionState === "PENDING" &&
        existing.response === null &&
        existing.walletTransaction === null &&
        existing.walletAmount === null &&
        existing.action.startsWith("WORKSHOP:") &&
        (existing.failureCode === "MISSION_NOT_COMPLETE" ||
          existing.failureCode === "MISSION_ALREADY_CLAIMED")
      )
        throw new Error(existing.failureCode);
      if (existing.transactionState === "COMPENSATED")
        throw new Error("FARM_MUTATION_COMPENSATED");
      if (existing.transactionState === "COMPENSATING")
        throw new Error("PERMANENT_MUTATION_RECOVERY_FAILURE");
      if (existing.response === null) {
        if (
          existing.transactionState === "WALLET_APPLIED" ||
          existing.transactionState === "WALLET_PENDING"
        ) {
          if (!input.recover) throw new Error("MUTATION_RECOVERY_REQUIRED");
          let recovered: T;
          try {
            recovered = await input.recover(tx);
          } catch (error) {
            if (input.isPermanentRecoveryError?.(error)) {
              // Durable marker prevents another retry from finalizing assets
              // while the post-rollback compensation is in flight.
              await journalDb
                .update(farmV2MutationTable)
                .set({
                  transactionState: "COMPENSATING",
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(farmV2MutationTable.userId, input.userId),
                    eq(farmV2MutationTable.requestId, input.requestId),
                  ),
                );
              throw new Error("PERMANENT_MUTATION_RECOVERY_FAILURE");
            }
            throw error;
          }
          await tx
            .update(farmV2MutationTable)
            .set({
              // Outside the permanent-recovery catch: a fence failure must not compensate a wallet.
              response: (input.receiptProtocol
                ? await input.receiptProtocol.encode(recovered, acquireReceiptOrderingFence)
                : recovered) as object,
              transactionState: "COMPLETED",
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(farmV2MutationTable.requestId, input.requestId),
                eq(farmV2MutationTable.userId, input.userId),
              ),
            );
          return recovered;
        }
        if (!input.durableWallet || existing.transactionState !== "PENDING")
          throw new Error("MUTATION_IN_PROGRESS");
      } else {
        if (input.refreshCompleted) {
          const refreshed = await input.execute(tx);
          await tx
            .update(farmV2MutationTable)
            .set({ response: refreshed as object, updatedAt: new Date() })
            .where(
              and(
                eq(farmV2MutationTable.requestId, input.requestId),
                eq(farmV2MutationTable.userId, input.userId),
              ),
            );
          return refreshed;
        }
        return input.receiptProtocol
          ? input.receiptProtocol.decode(existing.response as T)
          : (existing.response as T);
      }
    }

    if (!existing)
      await tx.insert(farmV2MutationTable).values({
        requestId: input.requestId,
        userId: input.userId,
        action: input.action,
        response: null,
      });

    // The domain mutation must use this same transaction. If it fails, the
    // idempotency reservation rolls back with the state mutation.
    const response = await (localCoinsEnabled() &&
    !(existing?.walletTransaction as { command?: unknown } | null)?.command
      ? localCoinTransaction.run(tx, () => input.execute(tx))
      : input.execute(tx));

    await tx
      .update(farmV2MutationTable)
      .set({
        response: (input.receiptProtocol
          ? await input.receiptProtocol.encode(response, acquireReceiptOrderingFence)
          : response) as object,
        transactionState: "COMPLETED",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(farmV2MutationTable.requestId, input.requestId),
          eq(farmV2MutationTable.userId, input.userId),
        ),
      );

    return response;
  });
}
