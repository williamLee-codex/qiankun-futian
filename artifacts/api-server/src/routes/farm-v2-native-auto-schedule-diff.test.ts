import {expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import {createFarmTerraceAutoSweep,TERRACE_AUTO_SWEEP_SQL} from "./farm-v2-terrace-auto-sweep";
const gates={FARM_V2_TERRACE_AUTO_HUNT_ENABLED:"1",FARM_V2_TERRACE_AUTO_SWEEP_ENABLED:"1",FARM_V2_TERRACE_NATIVE_AUTO_RELEASED:"1"};
const secret="isolated-schedule-test";
async function call(env:Record<string,string|undefined>,auth?:string,query:object={},method="GET",raw:unknown={status:"disabled",ran:0,skipped:0}){
 const run=vi.fn(async()=>raw);
 const out:{code?:number;body?:unknown;cache?:string}={};
 const req={path:"/farm/v2/terrace/auto-hunt/sweep",query,method,header:()=>auth};
 const res={setHeader(_k:string,v:string){out.cache=v;},status(v:number){out.code=v;return this;},json(v:unknown){out.body=v;}};
 await createFarmTerraceAutoSweep(run,env)(req as never,res as never,vi.fn());
 return {...out,run};
}
it("preserves the current schedules and adds only the approved Taipei and recovery schedules in both source configs",()=>{
 const original=[
  {path:"/api/farm/v2/recovery/sweep",schedule:"0 3 * * *"},
  {path:"/api/farm/v2/rank-settlement/sweep",schedule:"0 21 * * *"},
  {path:"/api/farm/v2/chaos/mail/sweep",schedule:"*/5 * * * *"}
 ];
 const added=[
  {path:"/api/farm/v2/recovery/sweep",schedule:"3,33 * * * *"},
  {path:"/api/farm/v2/terrace/auto-hunt/sweep",schedule:"0 0 * * 1"},
  {path:"/api/farm/v2/terrace/auto-hunt/sweep",schedule:"0 21 * * 1-6"}
 ];
 for(const file of ["../../../../vercel.json","../../../../deploy/farm-v2-api/vercel.json"]){
  const config=JSON.parse(readFileSync(new URL(file,import.meta.url),"utf8"));
  expect(config.crons).toEqual([added[0],...original,...added.slice(1)]);
  expect(config.crons).toEqual(expect.arrayContaining(original));
  expect(config.git.deploymentEnabled).toBe(false);
 }
 const monday=new Date("2026-12-21T00:00:00Z"),weekdays=new Date("2026-12-21T21:00:00Z");
 const taipei=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",weekday:"short",hour:"2-digit",minute:"2-digit"});
 expect(taipei.format(monday)).toMatch(/Mon[,]? 08:00/);
 expect(taipei.format(weekdays)).toMatch(/Tue[,]? 05:00/);
});
it("never invokes the native sweep when any release or runtime gate remains closed",async()=>{
 for(const k of Object.keys(gates)){
  const r=await call({...gates,[k]:"0",CRON_SECRET:secret},"Bearer "+secret);
  expect(r.code).toBe(404);expect(r.run).not.toHaveBeenCalled();
 }
});
it("requires the actual cron bearer and fixed private no-argument route",async()=>{
 for(const token of [undefined,"Bearer other"]){
  const r=await call({...gates,CRON_SECRET:secret},token);expect(r.code).toBe(403);expect(r.run).not.toHaveBeenCalled();
 }
 const r=await call({...gates,CRON_SECRET:secret},"Bearer "+secret);expect(r.body).toEqual({status:"disabled",ran:0,skipped:0});expect(r.run).toHaveBeenCalledTimes(1);
 expect(TERRACE_AUTO_SWEEP_SQL).toBe("select farm_v2_terrace.invoke_scheduled_auto_hunts_v1() as result");
 const bad=await call({...gates,CRON_SECRET:secret},"Bearer "+secret,{actorId:"bad"});expect(bad.code).toBe(400);expect(bad.run).not.toHaveBeenCalled();
});
it("does not acknowledge incomplete sweep as a successful run",async()=>{
 const r=await call({...gates,CRON_SECRET:secret},"Bearer "+secret,{},"GET",{status:"incomplete",ran:2,skipped:1});
 expect(r.code).toBe(503);
});
