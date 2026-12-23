// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PotSynthesisGrid } from './PotSynthesisGrid';
import { useFarmV2Scene } from './useFarmV2Scene';
const shortage = { material: '蘊靈砂', name: '蘊靈砂', required: 1, held: 0, missing: 1 };
const coins = async () => ({ coins: 100 });
function Fixture() {
  const scene = useFarmV2Scene('https://isolated.example.test/api/', 'synthetic-launch');
  if (!scene.data) return <p>{scene.error ?? 'Loading synthetic inventory'}</p>;
  return <><PotSynthesisGrid warehouse={scene.data.warehouse} busy={scene.busy || scene.loading}
    readWallet={coins} transact={scene.workshop} refreshFarm={scene.refresh} /><output data-testid="pending">{scene.pendingWorkshop.length}</output></>;
}
function mockPortal(outcome: 'shortage' | 'timeout' | 'invalid') {
  let held = 1;
  const mutations: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (path.endsWith('/session')) return json({ userId: 'isolated-player', sessionToken: 'fvs1.mock', reauthenticateUrl: 'https://isolated.example.test/launch' });
    if (path.endsWith('/state')) return json({ player: { warehouseState: {
      seeds: {1:0,2:0,3:0,4:0,5:0,6:0}, crops:{1:3,2:0,3:0,4:0,5:0,6:0},
      workshop: { pots:[], decor:[], potGallery:{}, decorGallery:{}, materials: { 蘊靈砂: held, 九霄玉髓: 0 } },
    } }, lands: Array.from({length:6}, (_, index) => ({ landId: index + 1, lifecycle:'EMPTY', accessActive:true, plantedQuantity:0, maturesAt:null })) });
    if (path.endsWith('/workshop')) {
      const id = new Headers(init?.headers).get('x-request-id');
      if (!id) throw Error('Missing request identity');
      mutations.push(id); held = 0;
      if (outcome === 'timeout') throw Object.assign(new Error('Synthetic timeout'), {name:'TimeoutError'});
      return json({ error: 'FARM_MATERIALS_INSUFFICIENT', details: { shortages: [
        outcome === 'invalid' ? { ...shortage, missing: 12 } : shortage,
      ] } }, 409);
    }
    throw Error('Unexpected isolated route: ' + path);
  });
  vi.stubGlobal('fetch', fetchMock);
  return mutations;
}
async function begin() {
  render(<Fixture />);
  const button = await screen.findByRole('button', { name: '合成黃階盆栽' });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
  return button;
}
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });
it('shows an authoritative shortage, disables resubmission, and removes only its settled pending request', async () => {
  const mutations = mockPortal('shortage');
  const button = await begin();
  await screen.findByText('蘊靈砂：需求 1、持有 0、缺少 1');
  expect(screen.queryByText(/尚未確認合成結果|合成成功/)).toBeNull();
  expect(screen.getByTestId('pending').textContent).toBe('0');
  expect(button.hasAttribute('disabled')).toBe(true);
  fireEvent.click(button);
  expect(mutations).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name:'更新合成材料' }));
  await screen.findByText(/暫不可合成/);
  expect(button.hasAttribute('disabled')).toBe(true);
  expect(screen.queryByText(/合成未執行/)).toBeNull();
  expect(mutations).toHaveLength(1);
});
it.each(['timeout', 'invalid'] as const)('keeps the safe uncertain state for %s', async (outcome) => {
  const mutations = mockPortal(outcome);
  const button = await begin();
  await screen.findByText(/尚未確認合成結果/);
  expect(screen.getByTestId('pending').textContent).toBe('1');
  expect(button.hasAttribute('disabled')).toBe(true);
  // An unconfirmed write stays pending; the client never retries POST automatically.
  expect(mutations).toHaveLength(1);
  expect(new Set(mutations).size).toBe(1);
});
