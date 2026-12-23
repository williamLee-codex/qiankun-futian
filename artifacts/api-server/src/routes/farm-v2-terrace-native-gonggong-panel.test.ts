import {expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import {createNativeGonggongPanel,GONGGONG_PANEL_SQL,safeGonggongPanel} from "./farm-v2-terrace-native-gonggong-panel";
import {readFarmV2Capabilities} from "../lib/farm-v2-capabilities";
const actor="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",team="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const payload={status:"ok",teamId:team,week:"2026-12-21",layer:13,open:true,remaining:2};
async function call(opts:{enabled?:boolean;actor?:string;app?:string;query?:object;body?:object;method?:string;result?:unknown;throwError?:boolean}={}){
 const query=vi.fn(async()=>{if(opts.throwError)throw Error("private");return {rows:[{result:opts.result??payload}]}});
 const out:{status?:number;body?:unknown;cache?:string}={};
 const req={method:opts.method??"GET",path:"/farm/v2/terrace/grid/gonggong",query:opts.query??{},body:opts.body};
 const res={locals:{authenticatedUserId:opts.actor??actor,authenticatedAppId:opts.app??"qiankun-futian"},setHeader(_k:string,v:string){out.cache=v;},status(v:number){out.status=v;return this;},json(v:unknown){out.body=v;}};
 await createNativeGonggongPanel(()=>opts.enabled??true,query)(req as never,res as never,vi.fn());
 return {...out,query};
}
it("requires explicit Gonggong panel and authority gates and a real actor",()=>{
 const flags={FARM_V2_TERRACE_GRID_664_ENABLED:"1",FARM_V2_TERRACE_GRID_READ_V1_ENABLED:"1",FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED:"1",FARM_V2_TERRACE_NATIVE_GONGGONG_ENABLED:"1",FARM_V2_TERRACE_NATIVE_GONGGONG_PANEL_RELEASED:"1"};
 expect(readFarmV2Capabilities(flags,actor).terrace.gonggongLive).toBe(true);
 expect(readFarmV2Capabilities(flags,"bad").terrace.gonggongLive).toBe(false);
 for(const key of Object.keys(flags))expect(readFarmV2Capabilities({...flags,[key]:"0"},actor).terrace.gonggongLive).toBe(false);
});
it("uses only authenticated actor as SQL input and returns exact panel",async()=>{
 const got=await call();expect(got.query).toHaveBeenCalledWith(GONGGONG_PANEL_SQL,[actor]);expect(got.body).toEqual(payload);expect(got.status).toBe(200);expect(got.cache).toBe("private, no-store");
});
it.each([{enabled:false},{actor:"bad"},{app:"other"},{query:{actorId:team}},{query:{teamId:team}},{body:{actorId:team}},{method:"POST"}])("never queries unauthorized or malformed input",async opts=>{
 const got=await call(opts);expect(got.status).not.toBe(200);expect(got.query).not.toHaveBeenCalled();
});
it.each([{...payload,layer:12},{...payload,remaining:4},{...payload,remaining:-1},{...payload,open:false,remaining:1},{...payload,privateData:true},{...payload,week:"2026-12-22"}])("fails closed on malformed authority projection",async result=>{
 expect(safeGonggongPanel(result)).toBe(false);expect((await call({result})).status).toBe(503);
});
it("accepts only valid closed/zero-budget projection and never exposes DB errors",async()=>{
 expect((await call({result:{...payload,open:false,remaining:0}})).status).toBe(200);
 expect((await call({result:{...payload,open:true,remaining:0}})).status).toBe(200);
 const result=await call({throwError:true});expect(result.status).toBe(503);expect(result.body).toEqual({error:"FARM_TERRACE_GONGGONG_PANEL_NOT_READY"});
});
it("keeps private scope, native grid, exact 664 geometry, shared daily mark usage and closed installation in candidate",()=>{
 const file=readFileSync(new URL("../../../../docs/sql/candidates/terrace-native-gonggong-panel.candidate.sql",import.meta.url),"utf8");
 for(const rule of ["session_user<>'farm_v2_runtime'","first_team_seat_v1(p_actor,p_at)","s.occupant_id IS DISTINCT FROM p_actor","read_native_grid_base_at_v1(p_actor,p_at)","<>664","<>12","barrier IS DISTINCT FROM 0","phase=13 AND all_clear","SELECT mark_taps","s.seat_no,c.day","greatest(0,3-used_marks)","singleton AND NOT enabled"])expect(file).toContain(rule);
 expect(file).not.toMatch(/GRANT\s+(SELECT|INSERT|UPDATE|DELETE|ALL)\s+/i);
 const route=readFileSync(new URL("./farm-v2.ts",import.meta.url),"utf8");
 expect(route.indexOf("router.get(GONGGONG_PANEL_PATH")).toBeGreaterThan(route.indexOf('router.use("/farm/v2", requireFarmV2LaunchIdentity)'));
 expect(route).toContain("farmTerraceGonggongEnabled(process.env)");
});
