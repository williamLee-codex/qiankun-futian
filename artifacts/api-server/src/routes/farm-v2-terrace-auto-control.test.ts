import {expect,it,vi} from "vitest";
import {createFarmTerraceAutoStatus,createFarmTerraceAutoToggle,parseNativeAutoToggleIntent,TERRACE_AUTO_CONTROL_PATH} from "./farm-v2-terrace-auto-control";
import {readFarmV2Capabilities} from "../lib/farm-v2-capabilities";
import {readFileSync} from "node:fs";
const actor="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",team="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const week="2026-12-21",seatedAt="2026-12-21T00:00:00.123456Z",requestId="toggle-original";
const scope={teamId:team,week};
const body={requestId,scope,seatedAt,enabled:false,expectedRevision:3};
function harness(opts:{control?:boolean;enable?:boolean;purchase?:boolean;actor?:string;app?:string;payload?:unknown;statusResult?:unknown;toggleResult?:unknown;query?:object;header?:string}={}){
 const read=vi.fn(async()=>opts.statusResult??{status:"ok",seatedAt,revision:3,owned:false,enabled:true,canEnable:true,purchaseAvailable:true,privateBalance:99});
 const toggle=vi.fn(async()=>opts.toggleResult??{status:"ok",enabled:false,revision:4,privateBalance:99});
 const deps={controlReady:()=>opts.control??true,enableReady:()=>opts.enable??false,purchaseReady:()=>opts.purchase??false,read,toggle};
 const out:{code?:number;body?:unknown;cache?:string}={};
 const response={locals:{authenticatedUserId:opts.actor??actor,authenticatedAppId:opts.app??"qiankun-futian"},setHeader(_key:string,v:string){out.cache=v},status(code:number){out.code=code;return this;},json(v:unknown){out.body=v;}};
 const req=(method:string)=>({method,path:TERRACE_AUTO_CONTROL_PATH,query:opts.query??(method==="GET"?scope:{}),header:()=>opts.header??requestId,body:opts.payload??body});
 return {out,read,toggle,req,invoke:async(method:string)=>{await (method==="GET"?createFarmTerraceAutoStatus(deps):createFarmTerraceAutoToggle(deps))(req(method) as never,response as never,vi.fn());}};
}
it("does not publish auto control unless explicitly released and actor is valid",()=>{
 const flags={FARM_V2_TERRACE_NATIVE_AUTO_CONTROL_RELEASED:"1",FARM_V2_TERRACE_GRID_664_ENABLED:"1",FARM_V2_TERRACE_GRID_READ_V1_ENABLED:"1"};
 expect(readFarmV2Capabilities(flags,actor).terrace.autoHuntLive).toBe(true);
 expect(readFarmV2Capabilities(flags,"bad").terrace.autoHuntLive).toBe(false);
 for(const k of Object.keys(flags))expect(readFarmV2Capabilities({...flags,[k]:"0"},actor).terrace.autoHuntLive).toBe(false);
});
it("uses authenticated actor and exact scope, strips unrelated data and respects disabled scheduler/purchase flags",async()=>{
 const h=harness();await h.invoke("GET");
 expect(h.read).toHaveBeenCalledWith(actor,team,week);
 expect(h.out.body).toEqual({status:"ok",scope,seatedAt,revision:3,owned:false,enabled:true,canEnable:false,purchaseAvailable:false});
 expect(h.out.cache).toBe("private, no-store");
});
it.each([{actor:"bad"},{app:"other"},{control:false},{query:{...scope,actorId:team}},{query:{...scope,week:"2026-12-22"}}])("refuses unauthorized or invalid reads",async opts=>{
 const h=harness(opts);await h.invoke("GET");expect(h.out.code).not.toBe(200);expect(h.read).not.toHaveBeenCalled();
});
it("allows disable even with closed scheduler, purchase and lost entitlement; exact seat revision and request ID",async()=>{
 const h=harness();await h.invoke("POST");expect(h.toggle).toHaveBeenCalledWith(actor,requestId,team,week,seatedAt,false,3);
 expect(h.out.body).toEqual({status:"ok",requestId,enabled:false,revision:4});
});
it("refuses newly enabled operation during scheduler close (without consuming request ID)",async()=>{
 const h=harness({payload:{...body,enabled:true}});await h.invoke("POST");expect(h.out.code).toBe(404);expect(h.toggle).not.toHaveBeenCalled();
});
it.each([{payload:{...body,actorId:team}},{payload:{...body,scope:{...scope,actorId:actor}}},{header:"different"},{payload:{...body,seatedAt:"garbage"}},{payload:{...body,expectedRevision:-1}}])("rejects malformed intent before Core authorization",async opts=>{
 const h=harness(opts);expect(parseNativeAutoToggleIntent(h.req("POST") as never)).toBeNull();await h.invoke("POST");expect(h.out.code).toBe(400);expect(h.toggle).not.toHaveBeenCalled();
});
it("returns exact terminal refusal, but malformed success remains uncertain",async()=>{
 const a=harness({toggleResult:{status:"revision_conflict"}});await a.invoke("POST");expect(a.out.body).toEqual({status:"revision_conflict",requestId});expect(a.out.code).toBe(409);
 const b=harness({toggleResult:{status:"ok",enabled:false,revision:9}});await b.invoke("POST");expect(b.out.code).toBe(503);expect(b.out.body).toMatchObject({requestId});
});
it("links exact Core OPEN attempt and uses private definer candidate without direct table access",()=>{
 const route=readFileSync(new URL("./farm-v2.ts",import.meta.url),"utf8");
 expect(route.indexOf("router.post(TERRACE_AUTO_CONTROL_PATH")).toBeGreaterThan(route.indexOf('router.use("/farm/v2", requireFarmV2LaunchIdentity)'));
 expect(route).toContain("authorizedRoute(autoToggleHandler)");
 expect(route).toContain("[actor,attempt.operationId,id,team,week,seatedAt,enable,revision]");
 const sql=readFileSync(new URL("../../../../docs/sql/candidates/terrace-native-auto-control-runtime-closed.candidate.sql",import.meta.url),"utf8");
 expect(sql).toContain("session_user<>'farm_v2_runtime'");
 expect(sql).toContain("public.farm_v2_identity_active(p_actor)");
 expect(sql).not.toMatch(/GRANT\s+(SELECT|INSERT|UPDATE|DELETE|ALL)\s+/i);
});
