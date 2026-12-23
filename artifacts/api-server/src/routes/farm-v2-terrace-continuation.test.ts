import {expect,it,vi} from "vitest";
import {createContinuationHandler,continuationReady} from "./farm-v2-terrace-continuation";
const actor="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",op="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",team="cccccccc-cccc-cccc-cccc-cccccccccccc";
const week="2026-12-21",seatedAt="2026-12-21T05:00:00.123456Z",requestId="request-renewal";
async function call(mode:"read"|"choice",options:any={}){
 const body=options.body??(mode==="read"?undefined:{week,seatedAt,requestId,teamId:team,enabled:true});
 const query=vi.fn(async(..._args:unknown[])=>({rows:[{result:options.result??(mode==="read"?{status:"ok",week,choices:[{teamId:team,seatedAt,enabled:false}]}:{status:"ok",enabled:true})}]}));
 const got:any={};const res:any={locals:{authenticatedUserId:actor,authenticatedAppId:options.app??"qiankun-futian"},setHeader(){},status(n:number){got.code=n;return this},json(v:unknown){got.body=v;got.code??=200;return this}};
 const handler=createContinuationHandler({ready:()=>options.ready??true,query,authority:()=>options.authority===null?undefined:options.authority??{userId:actor,operationId:op}},mode);
 await (handler as any)({method:mode==="read"?"GET":"POST",path:"/farm/v2/terrace/team/renew-opt-in",query:{},body,header:()=>requestId},res);
 return {...got,query};
}
it("closed by default; rejects actors, participants and mismatched intent before SQL",async()=>{
 expect(continuationReady({})).toBe(false);
 expect(continuationReady({FARM_V2_TERRACE_CONTINUATION_ENABLED:"1",FARM_V2_TERRACE_CONTINUATION_NATIVE_RELEASED:"1"})).toBe(true);
 for(const o of [{ready:false},{app:"other"},{authority:null},{authority:{userId:actor,operationId:op,participants:[]}},{body:{requestId,week,seatedAt,teamId:team,enabled:true,actorId:team}},{body:{requestId:"other",week,seatedAt,teamId:team,enabled:true}}]){
 const r=await call("choice",o);expect(r.code).not.toBe(200);expect(r.query).not.toHaveBeenCalled();
 }
});
it("reads only the authenticated actor, and submits exact authorized seat intent",async()=>{
 const a=await call("read");expect(a.code).toBe(200);expect(a.query.mock.calls[0]?.[1]).toEqual([actor]);expect(a.body.choices[0].enabled).toBe(false);
 const b=await call("choice");expect(b.code).toBe(200);expect(b.query.mock.calls[0]?.[1]).toEqual([actor,op,requestId,week,team,seatedAt,true]);expect(b.body).toEqual({status:"ok",requestId,enabled:true});
});
it("unconfirmed or mismatched SQL receipt is never success, while stale scope remains a rejection",async()=>{
 expect((await call("choice",{result:{status:"ok",enabled:false}})).code).toBe(503);
 expect((await call("choice",{result:{status:"stale_scope"}})).code).toBe(409);
 expect((await call("choice",{result:{status:"identity_required"}})).code).toBe(403);
});
