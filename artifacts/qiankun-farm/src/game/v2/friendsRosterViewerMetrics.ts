import { readFarmFieldBonusSources } from "./farmFieldBonusSources";
import { potAbilityForGrade } from "./potAbilityMatrix";
import { BASE_FRIEND_CAPACITY } from "./potDisplayRuntime";
import { POT_GRADES, type PotGrade } from "./potRuntime";

export type FriendsRosterViewerMetrics = {
  capacity: number | null;
  growth: number | null;
  harvest: number | null;
};

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export function readVerifiedFarmFriendCapacity(value: unknown): number | null {
  const warehouse = object(value);
  if (!warehouse || !object(warehouse.seeds) || !object(warehouse.crops)) return null;
  if (!Object.hasOwn(warehouse, "workshop")) return BASE_FRIEND_CAPACITY;
  const workshop = object(warehouse.workshop);
  if (!Array.isArray(workshop?.pots)) return null;
  let displayed: PotGrade | undefined;
  for (const item of workshop.pots) {
    const pot = object(item);
    if (!pot || typeof pot.species !== "number" || !Number.isInteger(pot.species)
        || pot.species < 1 || pot.species > 6 || typeof pot.displayed !== "boolean") return null;
    if (pot.species !== 3 || !pot.displayed) continue;
    const grade = POT_GRADES.find(known => known === pot.grade);
    if (!grade || displayed !== undefined) return null;
    displayed = grade;
  }
  if (!displayed) return BASE_FRIEND_CAPACITY;
  const ability = potAbilityForGrade(3, displayed);
  return ability.kind === "friends" ? BASE_FRIEND_CAPACITY + ability.slots : null;
}

/** Displays the current viewer's authenticated state, never recalculates settlement or changes quotas. */
export function friendsRosterViewerMetrics(
  warehouse: unknown,
  fieldBonusSources: unknown,
  now: number,
): FriendsRosterViewerMetrics {
  const { friendship } = readFarmFieldBonusSources(fieldBonusSources, now);
  return {
    capacity: readVerifiedFarmFriendCapacity(warehouse),
    growth: friendship?.effects?.growthPercent ?? null,
    harvest: friendship?.effects?.harvestPercent ?? null,
  };
}
