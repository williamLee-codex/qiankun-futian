// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FarmWorkshopPanel } from './FarmWorkshopPanel';
import { FORMATION_DEFINITIONS } from './formationCatalog';
import { FORMATION_NAMES } from './formationSourcesRuntime';
import type { WorkshopWarehouse } from './workshopRuntime';

afterEach(() => cleanup());

const [tier1, tier2, tier3] = FORMATION_DEFINITIONS;

function warehouse(
  formations: { id: string; expiresAt: number | null }[] = [],
  activeFormation: string | null = null,
): WorkshopWarehouse {
  return {
    seeds: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    crops: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
    workshop: {
      pots: [],
      decor: [],
      potGallery: {},
      decorGallery: {},
      materials: { 蘊靈砂: 0, 九霄玉髓: 0 },
      petFood: 0,
      formations,
      activeFormation,
    },
  };
}

const strip = () => within(screen.getByRole('list', { name: '可選護陣' }));

function renderTab(formations: { id: string; expiresAt: number | null }[] = [], activeFormation: string | null = null) {
  const transact = vi.fn(async () => true);
  render(<FarmWorkshopPanel tab="護陣" warehouse={warehouse(formations, activeFormation)} busy={false} transact={transact} />);
  return transact;
}

describe('洞府護陣 art panel', () => {
  it('shows the three formations as artwork plates with prices and the four benefits', () => {
    renderTab();
    expect(strip().getAllByRole('listitem')).toHaveLength(3);
    expect(strip().getByText(FORMATION_NAMES[tier1.id])).toBeTruthy();
    expect(strip().getByText(FORMATION_NAMES[tier2.id])).toBeTruthy();
    expect(strip().getByText(FORMATION_NAMES[tier3.id])).toBeTruthy();
    expect(screen.getByRole('img', { name: `${tier1.name}核定美術` })).toBeTruthy();
    const bonus = screen.getByRole('heading', { name: tier1.name }).closest('.farm-formation-plate')!;
    expect(bonus.querySelectorAll('li')).toHaveLength(4);
    expect(strip().getByText(`${tier1.priceCrystals} 水晶`)).toBeTruthy();
  });

  it('buys the first tier through the confirmation dialog', () => {
    const transact = renderTab();
    fireEvent.click(screen.getByRole('button', { name: `購買 ${tier1.priceCrystals} 水晶` }));
    expect(screen.getAllByRole('heading', { name: tier1.name }).length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: '確認購買' }));
    expect(transact).toHaveBeenCalledWith({ kind: 'purchaseFormation', formationId: tier1.id });
  });

  it('offers an upgrade for the price difference once a lower tier is owned', () => {
    const transact = renderTab([{ id: tier1.id, expiresAt: null }]);
    fireEvent.click(strip().getByText(FORMATION_NAMES[tier2.id]).closest('button')!);
    fireEvent.click(screen.getByRole('button', { name: `升級補差額 ${tier2.priceCrystals - tier1.priceCrystals} 水晶` }));
    fireEvent.click(screen.getByRole('button', { name: '確認購買' }));
    expect(transact).toHaveBeenCalledWith({ kind: 'purchaseFormation', formationId: tier2.id });
  });

  it('does not offer a lower tier once the top formation is owned', () => {
    renderTab([{ id: tier3.id, expiresAt: null }]);
    fireEvent.click(strip().getByText(FORMATION_NAMES[tier1.id]).closest('button')!);
    const buy = screen.getByRole('button', { name: `購買 ${tier1.priceCrystals} 水晶` }) as HTMLButtonElement;
    expect(buy.disabled).toBe(true);
  });

  it('marks an owned but unequipped tier and keeps switching in the owned list', () => {
    const transact = renderTab([{ id: tier1.id, expiresAt: null }]);
    expect(strip().getByText('已持有')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '裝備護陣' }));
    expect(transact).toHaveBeenCalledWith({ kind: 'switchFormation', formationId: tier1.id });
    const owned = within(screen.getByRole('list', { name: '持有護陣道具' }));
    expect(owned.getByText('永久有效')).toBeTruthy();
    expect(owned.getByText('未裝備')).toBeTruthy();
  });
});
