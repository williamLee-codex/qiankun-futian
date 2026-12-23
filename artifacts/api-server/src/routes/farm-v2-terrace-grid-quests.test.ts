import { createHash } from 'node:crypto';
import { expect,it,vi } from 'vitest';
import type {Request,Response} from 'express';
import {createFarmTerraceGridQuests,terraceBreakMedalSource} from './farm-v2-terrace-grid-quests';
const actor='51000000-0000-4000-8000-000000000088',definition='native-medal-source',pin=createHash('sha256').update(definition).digest('hex');
const path='/farm/v2/terrace/grid/quests',locals={authenticatedUserId:actor,authenticatedAppId:'qiankun-futian'};
const env=()=>({FARM_V2_TERRACE_BREAK_MEDALS_READ_V1:'1',FARM_V2_TERRACE_BREAK_MEDALS_SHA256:pin});
function res(l=locals){const r={locals:l,status:vi.fn(),json:vi.fn(),setHeader:vi.fn()};r.status.mockReturnValue(r);return r;}
const request={path,query:{path:path.slice(1)},method:'GET',body:{}};
it('keeps the original exact distinct-week 1/3/10 medal conditions',async()=>{
 for(const wins of [0,1,3,10]){const q=vi.fn().mockResolvedValueOnce({rows:[{ready:true,definition}]}).mockResolvedValueOnce({rows:[{result:{authority:'eligible_settled_break_championships',actorId:actor,wins}}]});const r=res();await createFarmTerraceGridQuests({enabled:()=>true,readSettledBreakingChampionships:terraceBreakMedalSource(q,env)})(request as unknown as Request,r as unknown as Response,vi.fn());expect(q).toHaveBeenCalledTimes(2);expect(r.json.mock.calls[0][0].medals.map((m:{target:number,earned:boolean})=>[m.target,m.earned])).toEqual([1,3,10].map(target=>[target,wins>=target]));}
});
it('fails closed when authority is disabled, changed, missing or mismatched',async()=>{
 for(const [enabled,ready,def,who] of [[false,true,definition,actor],[true,false,definition,actor],[true,true,'changed',actor],[true,true,definition,'wrong']] as const){const q=vi.fn().mockResolvedValueOnce({rows:[{ready,definition:def}]}).mockResolvedValueOnce({rows:[{result:{authority:'eligible_settled_break_championships',actorId:who,wins:10}}]});const r=res();await createFarmTerraceGridQuests({enabled:()=>enabled,readSettledBreakingChampionships:terraceBreakMedalSource(q,env)})(request as unknown as Request,r as unknown as Response,vi.fn());expect(r.status).toHaveBeenCalledWith(503);expect(r.json.mock.calls[0][0].medals).toBeUndefined();}
});
