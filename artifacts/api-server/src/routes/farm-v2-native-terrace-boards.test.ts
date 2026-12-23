import { createHash } from 'node:crypto';
import { expect,it,vi } from 'vitest';
import type {Request,Response} from 'express';
import {createNativeTerraceBoardsRead,safeNativeBoardReply} from './farm-v2-native-terrace-boards';
const actor='51000000-0000-4000-8000-000000000088',definition='native-source';
const pin=createHash('sha256').update(definition).digest('hex');
const rows={harmony:[{rank:1,player:'Team',team:'Team',value:10}],craft:[{rank:1,player:'本人',team:'Team',value:2},{rank:1,player:'其他仙友',team:'Other',value:2},{rank:3,player:'其他仙友',team:'Team',value:1}],breach:[]};
const path='/farm/v2/terrace/grid/boards',locals={authenticatedUserId:actor,authenticatedAppId:'qiankun-futian'};
function res(l=locals){const r={locals:l,status:vi.fn(),json:vi.fn(),setHeader:vi.fn()};r.status.mockReturnValue(r);return r;}
it('reads only the pinned native authority with verified actor and exact catch-all GET',async()=>{
 const q=vi.fn().mockResolvedValueOnce({rows:[{ready:true,definition}]}).mockResolvedValueOnce({rows:[{result:rows}]});const r=res();
 await createNativeTerraceBoardsRead(()=>true,()=>pin,q)({path,query:{path:path.slice(1)},body:{}} as unknown as Request,r as unknown as Response,vi.fn());
 expect(q).toHaveBeenCalledTimes(2);expect(q.mock.calls[1]).toEqual(['SELECT farm_v2_terrace.read_grid_boards_native_only_v1($1::uuid) AS result',[actor]]);
 expect(r.json).toHaveBeenCalledWith(rows);expect(r.setHeader).toHaveBeenCalledWith('Cache-Control','private, no-store');
});
it('fails closed for disabled, fake actor, body/query selector, fingerprint mismatch, or absent native source',async()=>{
 for(const [enabled,who,query,body,status] of [[false,locals,{},null,404],[true,{...locals,authenticatedAppId:'other'},{},null,403],[true,locals,{actor},null,400],[true,locals,{}, {week:'2026-12-14'},400]] as const){const q=vi.fn();const r=res(who);await createNativeTerraceBoardsRead(()=>enabled,()=>pin,q)({path,query,body} as unknown as Request,r as unknown as Response,vi.fn());expect(r.status).toHaveBeenCalledWith(status);expect(q).not.toHaveBeenCalled();}
 for(const [ready,fp,result] of [[true,'0'.repeat(64),rows],[false,pin,rows],[true,pin,null]] as const){const q=vi.fn().mockResolvedValueOnce({rows:[{ready,definition}]}).mockResolvedValueOnce({rows:[{result}]});const r=res();await createNativeTerraceBoardsRead(()=>true,()=>fp,q)({path,query:{}} as unknown as Request,r as unknown as Response,vi.fn());expect(r.status).toHaveBeenCalledWith(503);}
});
it('rejects leaked IDs and non-authoritative competition rankings',()=>{
 expect(safeNativeBoardReply(rows)).toBe(true);
 expect(safeNativeBoardReply({...rows,craft:[{...rows.craft[0],player:actor}]})).toBe(false);
 expect(safeNativeBoardReply({...rows,craft:[{...rows.craft[0],player:'Real Google Name'}]})).toBe(false);
 expect(safeNativeBoardReply({...rows,craft:[{...rows.craft[0],rank:2}]})).toBe(false);
 expect(safeNativeBoardReply({...rows,craft:[rows.craft[0],{...rows.craft[1],rank:2}]})).toBe(false);
 expect(safeNativeBoardReply({...rows,week:'2026-12-21'})).toBe(false);
});
