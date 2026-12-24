// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { PotSynthesisGrid } from './PotSynthesisGrid';
import type {WorkshopWarehouse} from './workshopRuntime';
const base=():WorkshopWarehouse=>({seeds:{1:0,2:0,3:0,4:0,5:0,6:0},crops:{1:3,2:0,3:0,4:0,5:0,6:0},workshop:{pots:[],decor:[],potGallery:{},decorGallery:{},materials:{蘊靈砂:1,九霄玉髓:0}}});
afterEach(cleanup);
describe('42-slot synthesis interaction',()=>{
 it('shows every species and level, including unowned pots',()=>{render(<PotSynthesisGrid warehouse={base()} busy={false} readWallet={async()=>({coins:3})} transact={async()=>true}/>);expect(screen.getAllByRole('button',{name:/持有/})).toHaveLength(42);expect(screen.getAllByRole('img')).toHaveLength(1)});
 it('marks only displayed species and grades, separately from the selected recipe', async () => {
  const w = base();
  w.workshop!.pots = [
   { id: 'selected-in-storage', species: 1, grade: '黃', displayed: false, acquiredAt: 1 },
   { id: 'shown-first', species: 1, grade: '玄', displayed: true, acquiredAt: 2 },
   { id: 'same-grade-in-storage', species: 1, grade: '玄', displayed: false, acquiredAt: 3 },
   { id: 'shown-sixth', species: 6, grade: '神', displayed: true, acquiredAt: 4 },
  ];
  const gridName = '六物種七階總覽';
  const props = { busy: false, readWallet: async () => ({ coins: 3 }), transact: async () => true };
  const view = render(<PotSynthesisGrid {...props} warehouse={w} />);
  const grid = within(screen.getByLabelText(gridName));
  const first = grid.getByRole('button', { name: '曜金粟 玄階盆栽，持有 2，展示中' });
  const sixth = grid.getByRole('button', { name: '混沌晶華 神階盆栽，持有 1，展示中' });
  expect(within(first).queryByText('展示中')).toBeNull();
  expect(within(sixth).queryByText('展示中')).toBeNull();
  expect(grid.queryAllByText('展示中')).toHaveLength(0);
  expect(first.classList.contains('pot-grid-cell-displayed')).toBe(true);
  expect(sixth.classList.contains('pot-grid-cell-displayed')).toBe(true);
  expect(grid.getAllByRole('button', {name:/展示中$/})).toHaveLength(2);
  expect(grid.getByRole('button', { name: '曜金粟 黃階盆栽，持有 1' }).getAttribute('aria-pressed')).toBe('true');
  expect(first.getAttribute('aria-pressed')).toBe('false');
  expect(grid.getByRole('button', { name: '曜金粟 靈植，持有 3' })).toBeTruthy();
  fireEvent.click(grid.getByRole('button', { name: '混沌晶華 地階盆栽，持有 0' }));
  expect(grid.queryAllByText('展示中')).toHaveLength(0);
  expect(grid.getAllByRole('button', {name:/展示中$/})).toHaveLength(2);

  const updated = { ...w, workshop: { ...w.workshop!, pots: w.workshop!.pots.map(p => ({
   ...p, displayed: p.id === 'selected-in-storage',
  })) } };
  view.rerender(<PotSynthesisGrid {...props} warehouse={updated} />);
  expect(grid.queryAllByText('展示中')).toHaveLength(0);
  expect(grid.getAllByRole('button', {name:/展示中$/})).toHaveLength(1);
  expect(grid.getByRole('button', { name: '曜金粟 黃階盆栽，持有 1，展示中' })).toBeTruthy();
  expect(grid.getByRole('button', { name: '曜金粟 玄階盆栽，持有 2' })).toBeTruthy();
  expect(grid.getByRole('button', { name: '混沌晶華 神階盆栽，持有 1' })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(/讀取金幣/)).toBeNull());
 });
 it('blocks missing materials even when the wallet is sufficient',async()=>{const w=base();w.workshop!.materials.蘊靈砂=0;render(<PotSynthesisGrid warehouse={w} busy={false} readWallet={async()=>({coins:100})} transact={async()=>true}/>);await waitFor(()=>expect(screen.getByRole('button',{name:'合成黃階盆栽'}).hasAttribute('disabled')).toBe(true));expect(screen.getByText(/暫不可合成/)).toBeTruthy()});
 it('checks actual coins and submits once without inventing success',async()=>{let finish!:(ok:boolean)=>void;const transact=vi.fn(()=>new Promise<boolean>(r=>{finish=r}));render(<PotSynthesisGrid warehouse={base()} busy={false} readWallet={async()=>({coins:3})} transact={transact}/>);const button=screen.getByRole('button',{name:'合成黃階盆栽'});await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false));fireEvent.click(button);fireEvent.click(button);expect(transact).toHaveBeenCalledTimes(1);expect(transact).toHaveBeenCalledWith({kind:'synthesize',species:1,grade:'黃',useDisplayed:false},expect.any(Function));expect(screen.queryByText(/合成成功/)).toBeNull();finish(true);await screen.findByText(/合成成功/)});
 it('keeps uncertain transaction separate from success',async()=>{render(<PotSynthesisGrid warehouse={base()} busy={false} readWallet={async()=>({coins:3})} transact={async()=>false}/>);const button=screen.getByRole('button',{name:'合成黃階盆栽'});await waitFor(()=>expect(button.hasAttribute('disabled')).toBe(false));fireEvent.click(button);await screen.findByText(/尚未確認合成結果/);expect(button.hasAttribute("disabled")).toBe(true)});
 it('raw plant opens the first-grade recipe rather than consuming anything',async()=>{const transact=vi.fn(async()=>true);render(<PotSynthesisGrid warehouse={base()} busy={false} readWallet={async()=>({coins:3})} transact={transact}/>);fireEvent.click(screen.getByRole('button',{name:/曜金粟 靈植，/}));fireEvent.click(screen.getByRole('button',{name:'查看黃階合成配方'}));expect(transact).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'合成黃階盆栽'})).toBeTruthy()});
 it('reads harvested plant quantities directly from the farm warehouse',async()=>{
  const w=base();w.crops[1]=9;w.crops[6]=4;
  render(<PotSynthesisGrid warehouse={w} busy={false} readWallet={async()=>({coins:100})} transact={async()=>true}/>);
  expect(screen.getByRole('button',{name:/曜金粟 靈植，持有 9/})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/曜金粟 靈植，持有 9/}));
  expect(screen.getByText('持有 9 株靈植')).toBeTruthy();
  expect(screen.getByText('9 / 3')).toBeTruthy();
  expect(screen.getByRole('button',{name:/混沌晶華 靈植，持有 4/})).toBeTruthy();
 });
 it('manages placement in synthesis, not in a duplicate bag grid',async()=>{
  const w=base();
  w.workshop!.pots=[{id:'pot-owned-1',species:1,grade:'黃',displayed:false,acquiredAt:1}];
  const transact=vi.fn(async()=>true);
  render(<PotSynthesisGrid warehouse={w} busy={false} readWallet={async()=>({coins:100})} transact={transact}/>);
  expect(screen.getByRole('button',{name:/曜金粟 黃階盆栽，持有 1/})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/曜金粟 黃階盆栽，持有 1/}));
  fireEvent.click(screen.getByRole('button',{name:'展示盆栽'}));
  await waitFor(()=>expect(transact).toHaveBeenCalledWith({kind:'displayPot',potId:'pot-owned-1'}));
  await screen.findByText(/操作已確認/);
 });
 it('does not submit placement twice while the server response is pending',async()=>{
  const w=base();
  w.workshop!.pots=[{id:'pot-owned-2',species:1,grade:'黃',displayed:true,acquiredAt:1}];
  let finish!:(ok:boolean)=>void;
  const transact=vi.fn(()=>new Promise<boolean>(resolve=>{finish=resolve}));
  render(<PotSynthesisGrid warehouse={w} busy={false} readWallet={async()=>({coins:100})} transact={transact}/>);
  const button=screen.getByRole('button',{name:'取下盆栽'});
  fireEvent.click(button);fireEvent.click(button);
  expect(transact).toHaveBeenCalledTimes(1);
  expect(transact).toHaveBeenCalledWith({kind:'removePot',species:1});
  finish(false);
  await screen.findByText(/操作未確認/);
  expect(button.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:/月海曇 黃階盆栽，持有 0/}));
  expect(button.hasAttribute('disabled')).toBe(true);
 });

 it('blocks synthesis when the server omits the workshop inventory',async()=>{
  const w=base();delete w.workshop;
  render(<PotSynthesisGrid warehouse={w} busy={false} readWallet={async()=>({coins:100})} transact={async()=>true}/>);
  expect(screen.getByRole('alert').textContent).toContain('已停止合成與擺放操作');
  await waitFor(()=>expect(screen.getByRole('button',{name:'合成黃階盆栽'}).hasAttribute('disabled')).toBe(true));
 });

});

it('distinguishes two owned Chaos Mystic pots from the one on display and automatically includes display only when needed',async()=>{
 const w=base(); w.workshop!.materials.蘊靈砂=4; w.workshop!.pots=[
  {id:'chaos-displayed',species:6,grade:'玄',displayed:true,acquiredAt:1},
  {id:'chaos-storage',species:6,grade:'玄',displayed:false,acquiredAt:2}
 ];
 const transact=vi.fn(async()=>true);
 const props={busy:false,readWallet:async()=>({coins:100}),transact};
 const view=render(<PotSynthesisGrid {...props} warehouse={w}/>);
 fireEvent.click(screen.getByRole('button',{name:'混沌晶華 玄階盆栽，持有 2，展示中'}));
 fireEvent.click(screen.getByRole('button',{name:'查看地階合成配方'}));
 expect(screen.getByText('合成後將自動替換展示中的盆栽。')).toBeTruthy();
 expect(screen.getByText('2 / 2')).toBeTruthy();
 expect(screen.queryByRole('checkbox')).toBeNull();
 const button=screen.getByRole('button',{name:'合成地階盆栽'});
 await waitFor(()=>expect(button).toHaveProperty('disabled',false));
 expect(transact).not.toHaveBeenCalled();
 fireEvent.click(button);
 expect(transact).toHaveBeenCalledWith({kind:'synthesize',species:6,grade:'地',useDisplayed:false},expect.any(Function));
 await screen.findByText(/合成成功/);
 const updated={...w,workshop:{...w.workshop!,pots:[{id:'chaos-result',species:6 as const,grade:'地' as const,displayed:true,acquiredAt:3}]}};
 view.rerender(<PotSynthesisGrid {...props} warehouse={updated}/>);
 const displayed=within(screen.getByRole('group',{name:'目前展示'}));
 expect(displayed.getByText('地階')).toBeTruthy();
 expect(displayed.getByText('靈韻 +9')).toBeTruthy();
 expect(screen.getByRole('button',{name:'混沌晶華 地階盆栽，持有 1，展示中'})).toBeTruthy();
});

it('prioritizes three stored pots and keeps display unchanged',async()=>{
 const w=base(); w.workshop!.materials.蘊靈砂=99;
 w.workshop!.pots=[0,1,2,3].map(i=>({id:'pot-'+i,species:1 as const,grade:'黃' as const,displayed:i===0,acquiredAt:i+1}));
 const transact=vi.fn(async()=>true);
 const props={busy:false,readWallet:async()=>({coins:1000}),transact};
 const view=render(<PotSynthesisGrid {...props} warehouse={w}/>);
 fireEvent.click(screen.getByRole('button',{name:/曜金粟 玄階盆栽/}));
 expect(screen.getByText('4 / 3')).toBeTruthy();
 expect(screen.queryByText('合成後將自動替換展示中的盆栽。')).toBeNull();
 expect(screen.getByText('合成品入庫，原展示功效維持不變。')).toBeTruthy();
 const button=screen.getByRole('button',{name:'合成玄階盆栽'});
 await waitFor(()=>expect(button).toHaveProperty('disabled',false));
 fireEvent.click(button);
 expect(transact).toHaveBeenCalledWith({kind:'synthesize',species:1,grade:'玄',useDisplayed:false},expect.any(Function));
 await screen.findByText(/合成成功/);
 const updated={...w,workshop:{...w.workshop!,pots:[w.workshop!.pots[0],{id:'result',species:1,grade:'玄' as const,displayed:false,acquiredAt:5}]}};
 view.rerender(<PotSynthesisGrid {...props} warehouse={updated}/>);
 expect(within(screen.getByRole('group',{name:'目前展示'})).getByText('黃階')).toBeTruthy();
});

it('does not count a display of another grade in recipe quantity', async()=>{
 const w=base(); w.workshop!.materials.蘊靈砂=99;
 w.workshop!.pots=[{id:'different',species:1,grade:'玄',displayed:true,acquiredAt:1},{id:'stored',species:1,grade:'黃',displayed:false,acquiredAt:2}];
 render(<PotSynthesisGrid warehouse={w} busy={false} readWallet={async()=>({coins:1000})} transact={async()=>true}/>);
 fireEvent.click(screen.getByRole('button',{name:/曜金粟 玄階盆栽/}));
 expect(screen.getByText('1 / 3')).toBeTruthy();
 expect(screen.queryByText('合成後將自動替換展示中的盆栽。')).toBeNull();
 expect(screen.getByRole('button',{name:'合成玄階盆栽'})).toHaveProperty('disabled',true);
});
