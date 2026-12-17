import type { db, pool } from "@workspace/db";

export type CandidateFriendDatabase = Readonly<{ pool: typeof pool; db: typeof db }>;
const issued = new WeakSet<object>();
const closed = () => new Error("FARM_FRIEND_ISOLATED_DATABASE_REQUIRED");

/**
 * Only the verified server composition may construct this dependency. A
 * separate catalog probe must attest the exact Neon branch and role before
 * any transaction. Never construct from HTTP, the ambient DSN, or an
 * owner client. Four sessions leave room for the journal fence, its pinned
 * plan writer, the authority lock, and the native mutation.
 */
export function createCandidateFriendDatabase(
  candidate: typeof pool, engine: typeof db,
  ambient: Readonly<{ ordinary: typeof pool; authority: typeof pool }>,
): CandidateFriendDatabase {
  const opts = candidate?.options;
  if (!ambient?.ordinary || !ambient.authority ||
      candidate === ambient.ordinary || candidate === ambient.authority ||
      !engine || engine.$client !== candidate ||
      typeof engine.transaction !== "function" || typeof candidate?.query !== "function" ||
      typeof candidate.connect !== "function" ||
      !opts || !Number.isInteger(opts.max) || opts.max! < 4 || opts.max! > 8 ||
      opts.database !== "farm_v2_acceptance_20261217" ||
      typeof opts.user !== "string" || !/^farm_v2_qa_[a-z0-9_]{2,36}$/.test(opts.user)) throw closed();
  const value = Object.freeze({ pool: candidate, db: engine });
  issued.add(value);
  return value;
}

export function isCandidateFriendDatabase(value: unknown): value is CandidateFriendDatabase {
  return typeof value === "object" && value !== null && issued.has(value);
}

const activePools = new WeakSet<object>();
/** A warm worker runs one multi-session QA request per dedicated pool. The
 * database journal still provides the same-batch lock across workers. */
export async function tryRunCandidateFriendDatabase<T>(
  scoped: CandidateFriendDatabase, run: () => Promise<T>,
): Promise<T | null> {
  if (!isCandidateFriendDatabase(scoped)) throw closed();
  if (activePools.has(scoped.pool)) return null;
  activePools.add(scoped.pool);
  try {
    return await run();
  } finally {
    activePools.delete(scoped.pool);
  }
}
