import type { FriendBatchKind } from "./farm-v2-borrow-all";

/**
 * Mount dependencies for the 仙緣閣 batch borrow / assist-harvest routes.
 *
 * The player-facing service and its native composition already exist; what was
 * missing was the Express mount. Three server adapters are injected by the Core
 * peer and are NOT implemented in this repository:
 *   - readAttestedIdentityPin      attested identity pin reader
 *   - verifySignedCandidateInvocation  signed Core invocation verifier
 *   - openBoundJournal             RLS journal + batch lock
 * While any of them is absent the mount stays closed, so the routes answer 404
 * and no debit path is reachable.
 */
export type FriendBatchAdapters = {
  readAttestedIdentityPin?: unknown;
  verifySignedCandidateInvocation?: unknown;
  openBoundJournal?: unknown;
};

export type FriendBatchMountDeps = {
  ready(): boolean;
  origin(): string;
  batch(request: Request, input: { mode: "start" | "receipt"; requestId: string; kind: FriendBatchKind }): Promise<Response>;
};

const closed = () => Response.json({ error: "FRIEND_BATCH_NOT_ENABLED" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });

export function createFriendBatchMountDeps(input: {
  adapters: FriendBatchAdapters | (() => FriendBatchAdapters);
  env?: Record<string, string | undefined>;
  compose?: (adapters: Required<FriendBatchAdapters>) => FriendBatchMountDeps["batch"];
}): FriendBatchMountDeps {
  const env = input.env ?? process.env;
  // Adapters are resolved per call so a Core composition registered at startup
  // is honoured without re-mounting the router.
  const read = () => (typeof input.adapters === "function" ? input.adapters() : input.adapters);
  const enabled = () => {
    const adapters = read();
    return typeof adapters.readAttestedIdentityPin === "function" &&
      typeof adapters.verifySignedCandidateInvocation === "function" &&
      typeof adapters.openBoundJournal === "function" &&
      env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1 === "1" &&
      env.FARM_V2_FRIEND_BATCH_MOUNT === "1" && typeof input.compose === "function";
  };
  return {
    ready: enabled,
    // Never derived from forwarding headers: only an explicit server-side pin.
    origin: () => env.FARM_V2_FRIEND_CANDIDATE_ORIGIN ?? "",
    async batch(request, payload) {
      if (!enabled()) return closed();
      return input.compose!(read() as Required<FriendBatchAdapters>)(request, payload);
    },
  };
}

export function describeFriendBatchMount(deps: FriendBatchAdapters, env: Record<string, string | undefined> = process.env) {
  const missing = (["readAttestedIdentityPin", "verifySignedCandidateInvocation", "openBoundJournal"] as const)
    .filter((key) => typeof deps[key] !== "function");
  return {
    candidateFlag: env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1 === "1",
    mountFlag: env.FARM_V2_FRIEND_BATCH_MOUNT === "1",
    missingAdapters: missing,
    ready: missing.length === 0 && env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1 === "1" && env.FARM_V2_FRIEND_BATCH_MOUNT === "1",
  };
}
