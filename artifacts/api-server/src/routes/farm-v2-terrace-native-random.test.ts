import {expect,it,vi} from 'vitest';
import {createNativeRandomHandler,nativeRandomReady} from './farm-v2-terrace-native-random';
const actor='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',op='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',team='cccccccc-cccc-cccc-cccc-cccccccccccc';const week='2026-12-21',seatedAt='2026-12-21T05:00:00.123456Z',requestId='req';
async function call(mode:'read'|'opt-in'|'match',opts:any={}){
 const normal=mode==='read'?undefined:mode==='match'?{requestId,week}:{requestId,week,teamId:team,seatedAt,enabled:true,expectedRevision:4};
 const query=vi.fn(async(..._args:unknown[])=>({rows:[{result:opts.result??(mode==='match'?{status:'joined',teamId:team,week,seat:5}:mode==='opt-in'?{status:'ok',enabled:true,revision:5}:{status:'ok',week,captains:[{teamId:team,seatedAt,enabled:true,revision:4}]})}]}));
 const got:any={};const res:any={locals:{authenticatedUserId:actor,authenticatedAppId:opts.app??'qiankun-futian'},setHeader(){},status(n:number){got.code=n;return this},json(v:unknown){got.body=v;got.code??=200;return this}};
 const handler=createNativeRandomHandler({ready:()=>opts.ready??true,query,authority:()=>opts.auth===null?undefined:opts.auth??{userId:actor,operationId:op}},mode);
 await (handler as any)({method:mode==='read'?'GET':'POST',path:mode==='match'?'/farm/v2/terrace/team/match':'/farm/v2/terrace/team/random-opt-in',query:{},body:opts.body??normal,header:()=>requestId},res);return {...got,query};
}
it('uses independent flags, rejects a forged target and anonymous write',async()=>{
 expect(nativeRandomReady({})).toBe(false);expect(nativeRandomReady({FARM_V2_TERRACE_RANDOM_MATCH_ENABLED:'1',FARM_V2_TERRACE_NATIVE_RANDOM_COLOCATED_RELEASED:'1'})).toBe(true);
 for(const opts of [{ready:false},{app:'other'},{auth:null},{body:{requestId,week,teamId:team}},{body:{requestId:'other',week}}]){const r=await call('match',opts);expect(r.code).not.toBe(200);expect(r.query).not.toHaveBeenCalled();}
});
it('binds match and opt-in to exact trusted attempt; no target passed to match',async()=>{
 const m=await call('match');expect(m.code).toBe(200);expect(m.query.mock.calls[0]?.[1]).toEqual([actor,op,requestId,week]);expect(m.body).toEqual({status:'joined',requestId,teamId:team,week,seat:5});
 const t=await call('opt-in');expect(t.code).toBe(200);expect(t.query.mock.calls[0]?.[1]).toEqual([actor,op,requestId,team,week,seatedAt,true,4]);expect(t.body.revision).toBe(5);
 expect((await call('opt-in',{result:{status:'ok',enabled:true,revision:1}})).code).toBe(503);
});
it('status reads caller only; malformed or uncertain receipt never claims success',async()=>{
 const s=await call('read');expect(s.code).toBe(200);expect(s.query.mock.calls[0]?.[1]).toEqual([actor]);expect(s.body.captains.length).toBe(1);
 expect((await call('match',{result:{status:'joined',teamId:team,week,seat:51}})).code).toBe(503);
 expect((await call('match',{result:{status:'friend_capacity_full'}})).body).toEqual({status:'friend_capacity_full',requestId});
});
