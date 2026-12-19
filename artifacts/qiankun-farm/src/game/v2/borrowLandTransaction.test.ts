import { describe, expect, it } from 'vitest';
import { createFriendInteractionState } from './friendInteractionRuntime';
import { createEmptyFarmWarehouse } from './warehouseRuntime';
import { executeLockedBorrowLandTransaction } from './borrowLandTransaction';

describe('Farm V2 locked borrow land transaction', () => {
  it('persists borrowed quantity and credits borrower warehouse', () => {
    const now = 10 * 60 * 60 * 1000;
    const result = executeLockedBorrowLandTransaction({
      interactionState: createFriendInteractionState(now),
      friendUid: 'owner',
      now,
      mutualFriends: true,
      targetFarmerActive: false,
      lands: [{
        landId: 2,
        lifecycle: 'MATURE',
        accessActive: true,
        plantedQuantity: 10,
        plantedAt: 0,
        maturesAt: 6 * 60 * 60 * 1000,
      }],
      pets: { suanniActive: false, tingActive: false, qilinActive: false },
      rng: { next: () => 0.99 },
      borrowerWarehouse: createEmptyFarmWarehouse(),
    });

    expect(result.successful).toBe(true);
    expect(result.lands[0].plantedQuantity).toBe(7);
    expect(result.lands[0].lifecycle).toBe('MATURE');
    expect(result.borrowerWarehouse.crops[2]).toBe(3);
  });

  it('never reduces the target batch below one crop', () => {
    const now = 10 * 60 * 60 * 1000;
    const result = executeLockedBorrowLandTransaction({
      interactionState: createFriendInteractionState(now),
      friendUid: 'owner',
      now,
      mutualFriends: true,
      targetFarmerActive: false,
      lands: [{
        landId: 2,
        lifecycle: 'MATURE',
        accessActive: true,
        plantedQuantity: 2,
        plantedAt: 0,
        maturesAt: 6 * 60 * 60 * 1000,
      }],
      pets: { suanniActive: false, tingActive: false, qilinActive: false },
      rng: { next: () => 0.99 },
      borrowerWarehouse: createEmptyFarmWarehouse(),
    });
    expect(result.lands[0].plantedQuantity).toBe(1);
    expect(result.borrowerWarehouse.crops[2]).toBe(1);
  });
  it.each([0.49, 0.5])('applies revised recipient-only double with roll %s after Suanni', (roll) => {
    const now = 10 * 60 * 60 * 1000;
    const lands = ([2, 3] as const).map(landId => ({
      landId, lifecycle: 'MATURE' as const, accessActive: true,
      plantedQuantity: 20, plantedAt: 0, maturesAt: 0,
    }));
    const result = executeLockedBorrowLandTransaction({
      interactionState: createFriendInteractionState(now),
      friendUid: 'owner', now, mutualFriends: true, targetFarmerActive: false,
      lands, pets: { suanniActive: true, tingActive: true, qilinActive: true,
        rules: 'revised', tingDoubleEligible: true },
      rng: { next: () => roll }, borrowerWarehouse: createEmptyFarmWarehouse(),
    });
    expect(result.lands.map(l => l.plantedQuantity)).toEqual([16, 20]);
    expect(result.borrowerWarehouse.crops[2]).toBe(roll < 0.5 ? 8 : 4);
    expect(result.borrowerWarehouse.crops[3]).toBe(0);
    expect(result.interactionState.borrowSuccessCount).toBe(1);
  });
  it('retains the 30% second field if revised mode is absent', () => {
    const now = 10 * 60 * 60 * 1000;
    const lands = ([2, 3] as const).map(landId => ({
      landId, lifecycle: 'MATURE' as const, accessActive: true,
      plantedQuantity: 20, plantedAt: 0, maturesAt: 0,
    }));
    const result = executeLockedBorrowLandTransaction({
      interactionState: createFriendInteractionState(now), friendUid: 'owner',
      now, mutualFriends: true, targetFarmerActive: false, lands,
      pets: { suanniActive: false, tingActive: true, qilinActive: false },
      rng: { next: () => 0.29 }, borrowerWarehouse: createEmptyFarmWarehouse(),
    });
    expect(result.lands.map(l => l.plantedQuantity)).toEqual([14, 14]);
    expect([result.borrowerWarehouse.crops[2], result.borrowerWarehouse.crops[3]]).toEqual([6, 6]);
    expect(result.interactionState.borrowSuccessCount).toBe(1);
  });
});