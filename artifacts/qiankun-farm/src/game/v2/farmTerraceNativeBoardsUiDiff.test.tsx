// @vitest-environment jsdom
import { afterEach,expect,it,vi } from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {FarmTerrace664} from './terrace664/FarmTerrace664';
import type {TerraceTransport} from './terrace664/terrace664Transport';
afterEach(cleanup);
it('shows only native boards tab in basic mode under the explicit capability and hides advanced quests',async()=>{
 const boards=vi.fn().mockResolvedValue({harmony:[{rank:1,player:'青禾',team:'青禾',value:100}],craft:[],breach:[]});
 const transport={read:vi.fn().mockRejectedValue(Error()),boards} as unknown as TerraceTransport;
 const v=render(<FarmTerrace664 transport={transport} assetBase='/' manualOnly/>);
 expect(screen.queryByRole('tab',{name:'三榜'})).toBeNull();
 expect(boards).not.toHaveBeenCalled();
 v.rerender(<FarmTerrace664 transport={transport} assetBase='/' manualOnly boardsEnabled/>);
 fireEvent.click(screen.getByRole('tab',{name:'三榜'}));
 expect(await screen.findByText('本週即時榜分，尚非結算發獎結果')).toBeTruthy();
 expect(screen.getByText(/青禾.*100/)).toBeTruthy();
 expect(screen.queryByRole('tab',{name:'尋寶與勳章'})).toBeNull();
 v.rerender(<FarmTerrace664 transport={transport} assetBase='/' manualOnly/>);
 await waitFor(()=>expect(screen.queryByText(/青禾.*100/)).toBeNull());
});
it('does not represent a failed authoritative read as empty boards',async()=>{
 const transport={read:vi.fn().mockRejectedValue(Error()),boards:vi.fn().mockRejectedValue(Error())} as unknown as TerraceTransport;
 render(<FarmTerrace664 transport={transport} assetBase='/' manualOnly boardsEnabled/>);
 fireEvent.click(screen.getByRole('tab',{name:'三榜'}));
 await waitFor(()=>expect(screen.getAllByText('尚未確認').length).toBe(3));
 expect(screen.queryByText('本週尚無名次')).toBeNull();
});

it('reads native medals independently and revokes access with the capability',async()=>{
 const quests=vi.fn().mockResolvedValue({treasure_hunt:[],medals:[{code:'B1',label:'Break medal',target:1,progress:1,claimed:false,earned:true}]});
 const transport={read:vi.fn().mockRejectedValue(Error()),quests} as unknown as TerraceTransport;
 const v=render(<FarmTerrace664 transport={transport} assetBase='/' manualOnly breakMedalsEnabled/>);
 expect(screen.queryByRole('tab',{name:'三榜'})).toBeNull();
 fireEvent.click(screen.getByRole('tab',{name:'破障勳章'}));
 expect(await screen.findByText(/Break medal/)).toBeTruthy();
 expect(quests).toHaveBeenCalledTimes(1);
 v.rerender(<FarmTerrace664 transport={transport} assetBase='/' manualOnly/>);
 await waitFor(()=>expect(screen.queryByText(/Break medal/)).toBeNull());
});