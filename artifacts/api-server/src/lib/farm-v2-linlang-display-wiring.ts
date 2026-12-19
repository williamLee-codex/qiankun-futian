import {
  workshopPublicState,
  workshopState,
  type WorkshopCommand,
  type WorkshopWarehouse,
} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import {
  planLinlangDisplay,
  reconcileLinlangDisplay,
  type LinlangState,
} from "./farm-v2-linlang-display";

/** Reuse the authenticated workshop mutation. Never initiate a wallet entry. */
export function planExistingLinlangDisplay(
  warehouse: WorkshopWarehouse,
  command: WorkshopCommand,
  id: string,
  now: number,
  flag: unknown,
) {
  if (command.kind !== "setDecorMode" && command.kind !== "placeDecor") return;
  if (flag !== "1") {
    if (command.kind === "setDecorMode") throw new Error("FARM_COLLECTION_DISPLAY_DISABLED");
    return;
  }
  const plan = planLinlangDisplay(workshopState(warehouse), command, id, now, true);
  const next = { ...warehouse, workshop: plan.state };
  return {
    warehouse: next, cost: plan.cost, reward: plan.reward,
    referenceId: plan.referenceId, ...workshopPublicState(next),
  };
}

/** Reconcile only the new post-mutation plan, never calculate price or replay a receipt. */
export function reconcileLinlangMutationPlan<T extends { warehouse: WorkshopWarehouse }>(
  plan: T,
  command: WorkshopCommand,
  flag: unknown,
): T {
  if (
    flag !== "1" ||
    (command.kind !== "buyDecor" && command.kind !== "displayPot" &&
     command.kind !== "removePot" && command.kind !== "synthesize")
  ) return plan;
  const state: LinlangState = workshopState(plan.warehouse);
  if (state.decorMode !== "auto" && state.decorMode !== "manual" && state.decorMode !== "none") return plan;
  const warehouse = { ...plan.warehouse, workshop: reconcileLinlangDisplay(state, true) };
  return { ...plan, warehouse, ...workshopPublicState(warehouse) };
}
