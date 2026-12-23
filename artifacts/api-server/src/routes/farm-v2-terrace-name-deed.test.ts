import { expect,it,vi } from "vitest";
import { createNameDeedHandler,nameDeedReady } from "./farm-v2-terrace-name-deed";
const actor="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",op="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",team="cccccccc-cccc-cccc-cccc-cccccccccccc";
const body={requestId:"req",teamId:team,week:"2026-12-21",seatedAt:"2026-12-21T05:00:00.123456Z"};
async function call(opts:{ready?:boolean;auth?:any;body?:any;app?:string;value?:unknown;mode?:"read"|"purchase"}={}){
 const query=vi.fn(async()=>({rows:[{result:opts.value??{status:"purchased",transactionId:op,teamId:team,week:body.week,assigned:true}}]}));
 const got:any={};const res:any={locals:{authenticatedUserId:actor,authenticatedAppId:opts.app??"qiankun-futian"},setHeader(){},status(n:number){got.code=n;return this},json(x:unknown){got.body=x;}};
 const mode=opts.mode??"purchase";
 const h=createNameDeedHandler({ready:()=>opts.ready??true,authority:()=>opts.auth===null?undefined:opts.auth??{userId:actor,operationId:op},query},mode);
 await (h as any)({method:mode==="purchase"?"POST":"GET",path:"/farm/v2/terrace/name-deed"+(mode==="purchase"?"/purchase":""),query:{},body:opts.body??(mode==="purchase"?body:undefined),header:()=>"req"},res);
 return {...got,query};
}
it("closes until both independent server flags and refuses any actor override",async()=>{
 expect(nameDeedReady({})).toBe(false);expect(nameDeedReady({FARM_V2_TERRACE_NAME_DEED_ENABLED:"1",FARM_V2_TERRACE_NAME_DEED_NATIVE_RELEASED:"1"})).toBe(true);
 for(const opts of [{ready:false},{app:"other"},{auth:null},{body:{...body,actorId:actor}},{body:{...body,price:1}}]){const r=await call(opts);expect(r.code).not.toBe(200);expect(r.query).not.toHaveBeenCalled();}
});
it("binds trusted permit and exact captain scope, projects only exact receipt",async()=>{
 const r=await call();expect(r.code).toBe(200);expect(r.query.mock.calls[0]?.[1]).toEqual([actor,op,"req",team,body.week,body.seatedAt]);expect(r.body).toEqual({status:"purchased",requestId:"req",transactionId:op,teamId:team,week:body.week,assigned:true});
 expect((await call({value:{status:"purchased",transactionId:op,teamId:team,week:body.week,assigned:false}})).code).toBe(503);
});
it("exposes zero qualifying weeks without charging and reads only trusted actor",async()=>{
 const r=await call({mode:"read",value:{status:"ok",teamId:team,week:body.week,seatedAt:body.seatedAt,displayName:"Known team",eligibility:{status:"finalized_evidence_required",qualifyingWeeks:0,qualifies:false},owned:false,assigned:false}});
 expect(r.code).toBe(200);expect(r.query.mock.calls[0]?.[1]).toEqual([actor]);expect(r.body.eligibility.qualifies).toBe(false);
});
