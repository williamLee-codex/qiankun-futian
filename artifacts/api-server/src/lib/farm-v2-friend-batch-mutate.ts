/**
 * Farm-side child mutation for the 仙緣閣 batch service.
 *
 * This is a thin adapter: the single-friend transaction, its authority check and
 * every reward value stay in mutateFarmV2FriendOneClick. The batch service only
 * decides which friend to visit and in what order.
 */
export type FriendBatchChildInput = { actorId: string; targetId: string; requestId: string; kind: "BORROW" | "ASSIST" };
export type FriendOneClickMutation = (
  input: { userId: string; targetId: string; requestId: string; kind: "BORROW" | "ASSIST" },
  loadRoster: () => Promise<unknown>,
) => Promise<{ successful?: boolean } | null | undefined>;

export function createFarmBatchMutate(deps: {
  mutate: FriendOneClickMutation;
  /** Same verified roster the batch was planned from; each child re-checks it. */
  loadRoster: () => Promise<unknown>;
}) {
  return async (input: FriendBatchChildInput): Promise<{ successful: boolean }> => {
    const result = await deps.mutate(
      { userId: input.actorId, targetId: input.targetId, requestId: input.requestId, kind: input.kind },
      deps.loadRoster,
    );
    // Only an explicit success counts; a missing receipt must never be read as paid.
    return { successful: result?.successful === true };
  };
}
