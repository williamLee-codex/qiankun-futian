import type { FarmPetId, FarmPetState } from './petRuntime';

export interface ActiveFarmPetEffects {
  suanniProtection: boolean;
  tingSecondField: boolean;
  qilinBlock: boolean;
}

export function getActiveFarmPetId(state: FarmPetState, now: number): FarmPetId | null {
  const { activePetId, activeUntil, owned } = state;
  // Incomplete persisted records must not grant an indefinite active effect.
  if (!activePetId || !owned.has(activePetId) || typeof activeUntil !== 'number' ||
      !Number.isSafeInteger(activeUntil) || !Number.isSafeInteger(now) || activeUntil <= now) return null;
  return activePetId;
}

export function getActiveFarmPetEffects(
  state: FarmPetState,
  now: number,
): ActiveFarmPetEffects {
  const active = getActiveFarmPetId(state, now);
  return {
    suanniProtection: active === '辟邪狻猊',
    tingSecondField: active === '噬時諦聽',
    qilinBlock: active === '乾坤麒麟',
  };
}

/**
 * Only the currently active pet contributes effects. Ownership by itself
 * never grants a passive effect.
 */
export function isFarmPetEffectActive(
  state: FarmPetState,
  petId: FarmPetId,
  now: number,
): boolean {
  return getActiveFarmPetId(state, now) === petId;
}

/** Verified live harvest only; never infer past guardians from the current pet. */
export function deterministicFarmSpiritYieldPercent(state:FarmPetState,landId:number,now:number):0|10|15 {
  if(!Number.isSafeInteger(landId) || landId<1 || landId>5 || !Number.isSafeInteger(now) ||
    state.activeUntil===null || !Number.isSafeInteger(state.activeUntil) || state.activeUntil<=now) return 0;
  const active=getActiveFarmPetId(state,now);
  if(!active || !state.owned.has(active))return 0;
  return active==="尋星犬"?10:active==="乾坤麒麟"?15:0;
}
