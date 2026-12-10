import {
  createFarmPetState,
  FARM_V2_PETS,
  reconcileMilestonePets,
  type FarmPetId,
} from "../../../qiankun-farm/src/game/v2/petRuntime";
import { getActiveFarmPetEffects } from "../../../qiankun-farm/src/game/v2/petEffectsRuntime";
import { decodeFarmPetState } from "./farm-v2-json-codecs";

const knownPets = new Set(FARM_V2_PETS.map(({ id }) => id));
function knownPet(value: unknown): value is FarmPetId {
  return typeof value === "string" && knownPets.has(value as FarmPetId);
}

/** Project existing committed state only. Release flags cannot enable new transactions here. */
export function readFarmV2SpiritStatus(input: {
  petState: unknown;
  effectivePaidCrystals: number;
  now: number;
}) {
  const raw = input.petState as { owned?: unknown } | null;
  const state = reconcileMilestonePets({
    state: Array.isArray(raw?.owned) ? decodeFarmPetState(raw) : createFarmPetState(),
    effectivePaidCrystals:
      Number.isSafeInteger(input.effectivePaidCrystals) && input.effectivePaidCrystals >= 0
        ? input.effectivePaidCrystals
        : 0,
    now: input.now,
  });
  const { activePetId, activeUntil } = state;
  const active =
    knownPet(activePetId) &&
    state.owned.has(activePetId) &&
    typeof activeUntil === "number" &&
    Number.isSafeInteger(activeUntil) &&
    activeUntil > input.now
      ? { id: activePetId, untilMs: activeUntil }
      : null;
  return {
    active,
    owned: FARM_V2_PETS.map(({ id }) => id).filter((id) => state.owned.has(id)),
    borrowProtectionPercent:
      active && getActiveFarmPetEffects(state, input.now).suanniProtection
        ? (30 as const)
        : (0 as const),
    fixedYieldEnabled: false as const,
    fields: [],
  };
}
