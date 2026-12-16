// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FarmWorkshopPanel } from './FarmWorkshopPanel';
import { FORMATION_DEFINITIONS } from './formationCatalog';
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

const catalog = () => within(screen.getByRole('list', { name: '玄天陣典靈陣' }));
const owned = () => within(screen.getByRole('list', { name: '持有護陣道具' }));
const selectCatalog = (id = tier1.id) => {
  fireEvent.click(screen.getByRole('button', { name: '玄天陣典' }));
  fireEvent.change(screen.getByRole('combobox', { name: '選擇靈陣' }), { target: { value: id } });
};

function renderTab(formations: { id: string; expiresAt: number | null }[] = [], activeFormation: string | null = null) {
  const transact = vi.fn(async () => true);
  render(<FarmWorkshopPanel tab="護陣" warehouse={warehouse(formations, activeFormation)} busy={false} transact={transact} />);
  return transact;
}

describe('玄天陣典 formation storefront', () => {
  it('shows the three formations with their artwork, prices and the four benefits', () => {
    renderTab();
    for (const item of [tier1, tier2, tier3]) {
      selectCatalog(item.id);
      expect(catalog().getAllByRole('listitem')).toHaveLength(1);
      expect(catalog().getByText(item.name)).toBeTruthy();
    }
    selectCatalog();
    expect(catalog().getByText(`永久持有・${tier1.priceCrystals} 水晶`)).toBeTruthy();
    const plate = catalog().getByText(tier1.name).closest('[role="listitem"]')!;
    expect(plate.querySelector('img')!.getAttribute('src')).toContain('/images/farm/formations/');
    expect(plate.textContent).toContain('生長 +');
    expect(plate.textContent).toContain('收成 +');
    expect(plate.textContent).toContain('金幣 +');
    expect(plate.textContent).toContain('靈寵 +');
    expect(screen.getAllByRole('img', { name: /核定美術/ }).length).toBeGreaterThan(0);
  });

  it('buys the first tier through the confirmation dialog', () => {
    const transact = renderTab();
    selectCatalog();
    fireEvent.click(catalog().getByRole('button', { name: `購買 ${tier1.priceCrystals} 水晶` }));
    fireEvent.click(screen.getByRole('button', { name: /確認/ }));
    expect(transact).toHaveBeenCalledWith({ kind: 'purchaseFormation', formationId: tier1.id });
  });

  it('offers an upgrade for the price difference once a lower tier is owned', () => {
    const transact = renderTab([{ id: tier1.id, expiresAt: null }]);
    selectCatalog(tier2.id);
    fireEvent.click(catalog().getByRole('button', { name: `升級補差額 ${tier2.priceCrystals - tier1.priceCrystals} 水晶` }));
    fireEvent.click(screen.getByRole('button', { name: /確認/ }));
    expect(transact).toHaveBeenCalledWith({ kind: 'purchaseFormation', formationId: tier2.id });
  });

  it('does not offer a lower tier once the top formation is owned', () => {
    renderTab([{ id: tier3.id, expiresAt: null }]);
    selectCatalog();
    const plate = catalog().getByText(tier1.name).closest('[role="listitem"]')!;
    expect(within(plate as HTMLElement).queryByRole('button')).toBeNull();
    expect(plate.textContent).toContain('已持有更高階靈陣，無需購買');
  });

  it('marks an owned but unequipped tier and keeps switching in the owned list', () => {
    const transact = renderTab([{ id: tier1.id, expiresAt: null }]);
    expect(owned().getByText('未裝備')).toBeTruthy();
    fireEvent.click(owned().getByRole('button', { name: '裝備' }));
    expect(transact).toHaveBeenCalledWith({ kind: 'switchFormation', formationId: tier1.id });
    expect(owned().getByText('永久有效')).toBeTruthy();
  });
});

 describe('formation equipment presentation', () => {
  it('shows the selected owned formation artwork and canonical bonuses', () => {
    const transact = renderTab([{ id: tier3.id, expiresAt: null }], tier3.id);
    expect(owned().getByRole('img', { name: tier3.name })).toBeTruthy();
    expect(owned().getByText('生長速度 +20%')).toBeTruthy();
    expect(owned().getByText('作物收成 +15%')).toBeTruthy();
    expect(owned().getByText('收成金幣 +15%')).toBeTruthy();
    expect(owned().getByText('靈寵輔助 +20%')).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    fireEvent.click(owned().getByRole('button', { name: '卸下' }));
    expect(transact).toHaveBeenCalledWith({ kind: 'switchFormation', formationId: null });
  });
  it('keeps claim sources distinct and preserves achievement action', () => {
    const transact = renderTab();
    fireEvent.click(screen.getByRole('button', { name: '領取與兌換' }));
    expect(screen.getByRole('heading', { name: '天道酬勤' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '節慶兌換' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '兌換節慶護陣' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '領取已達成的成就護陣' }));
    expect(transact).toHaveBeenCalledWith({ kind: 'claimAchievementFormations' });
  });
});
