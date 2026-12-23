import {PgDialect} from "drizzle-orm/pg-core";
import {expect,it,vi} from "vitest";
import {runFarmV2RankMailSweep} from "./farm-v2-rank-mail-sweep";

const flags={FARM_V2_RANK_MAIL_ENABLED:"1", CRON_SECRET:"local-test-secret"};
it("does nothing while closed or without the actual cron credential",async()=>{
 const reader={execute:vi.fn()};
 expect((await runFarmV2RankMailSweep(reader, "Bearer local-test-secret", {})).status).toBe(404);
 for(const value of [undefined,"Bearer wrong-test-secret","Bearer  local-test-secret","Bearer local-test-secret ","local-test-secret"])
  expect((await runFarmV2RankMailSweep(reader,value,flags)).status).toBe(403);
 expect(reader.execute).not.toHaveBeenCalled();
});
it("delegates only to the existing official SQL routine and makes no payout itself",async()=>{
 const body={status:"fixture-only"};
 const reader={execute:vi.fn(async(_statement:import("drizzle-orm").SQL)=>({rows:[{result:body}]}))};
 expect(await runFarmV2RankMailSweep(reader,"Bearer local-test-secret",flags)).toEqual({status:200,body});
 const statement=new PgDialect().sqlToQuery(reader.execute.mock.calls[0][0]);
 expect(statement).toMatchObject({sql:"select public.farm_v2_rank_mail_maintenance() as result",params:[]});
});
it("fails closed when the routine has no confirmed receipt",async()=>{
 const reader={execute:vi.fn(async()=>({rows:[{result:null}]}))};
 await expect(runFarmV2RankMailSweep(reader,"Bearer local-test-secret",flags)).rejects.toThrow("FARM_V2_RANK_MAIL_UNAVAILABLE");
});
it("uses the same authenticated receiver for the independently gated break-mail worker",async()=>{
 const phase={FARM_V2_TERRACE_BREAK_RANK_MAIL_V1_ENABLED:"1",CRON_SECRET:"local-test-secret"};
 const reader={execute:vi.fn(async(_statement:import("drizzle-orm").SQL)=>({rows:[{result:{status:"paused"}}]}))};
 expect((await runFarmV2RankMailSweep(reader,"Bearer incorrect",phase)).status).toBe(403);
 expect(reader.execute).not.toHaveBeenCalled();
 expect(await runFarmV2RankMailSweep(reader,"Bearer local-test-secret",phase)).toEqual({status:200,body:{terraceBreakMail:{status:"paused"}}});
 expect(new PgDialect().sqlToQuery(reader.execute.mock.calls[0][0]).sql)
  .toBe("select public.farm_v2_break_rank_mail_maintenance_v1() as result");
});
it("does not interrupt existing rank mail if the new worker is unavailable",async()=>{
 const reader={execute:vi.fn<(_statement:import("drizzle-orm").SQL)=>Promise<{rows:{result:unknown}[]}>>()
   .mockResolvedValueOnce({rows:[{result:{status:"ready",queued:1}}]})
   .mockRejectedValueOnce(new Error("Unavailable"))};
 const out=await runFarmV2RankMailSweep(reader,"Bearer local-test-secret",
  {...flags,FARM_V2_TERRACE_BREAK_RANK_MAIL_V1_ENABLED:"1"});
 expect(out).toEqual({status:200,body:{status:"ready",queued:1,terraceBreakMail:{status:"unavailable"}}});
});
it("runs craft only with its independent existing-cron release flag",async()=>{
 const reader={execute:vi.fn(async(_statement:import('drizzle-orm').SQL)=>({rows:[{result:{status:'paused'}}]}))};
 const craft={FARM_V2_TERRACE_CRAFT_RANK_MAIL_V1_ENABLED:'1',CRON_SECRET:'local-test-secret'};
 expect((await runFarmV2RankMailSweep(reader,'Bearer wrong',craft)).status).toBe(403);
 expect(reader.execute).not.toHaveBeenCalled();
 expect(await runFarmV2RankMailSweep(reader,'Bearer local-test-secret',craft)).toEqual({status:200,body:{terraceCraftMail:{status:'paused'}}});
 expect(new PgDialect().sqlToQuery(reader.execute.mock.calls[0][0]).sql).toBe('select public.farm_v2_craft_rank_mail_maintenance_v1() as result');
});
it("preserves classic and break worker receipts when craft is unavailable",async()=>{
 const reader={execute:vi.fn<(_statement:import('drizzle-orm').SQL)=>Promise<{rows:{result:unknown}[]}>>()
 .mockResolvedValueOnce({rows:[{result:{status:'ready',queued:1}}]})
 .mockResolvedValueOnce({rows:[{result:{status:'ready',accepted:2}}]})
 .mockRejectedValueOnce(Error('unavailable'))};
 expect(await runFarmV2RankMailSweep(reader,'Bearer local-test-secret',{...flags,FARM_V2_TERRACE_BREAK_RANK_MAIL_V1_ENABLED:'1',FARM_V2_TERRACE_CRAFT_RANK_MAIL_V1_ENABLED:'1'})).toEqual({status:200,body:{status:'ready',queued:1,terraceBreakMail:{status:'ready',accepted:2},terraceCraftMail:{status:'unavailable'}}});
});
it("dispatches Harmony only through existing cron and preserves other workers",async()=>{
 const h={FARM_V2_TERRACE_HARMONY_RANK_MAIL_V1_ENABLED:'1',CRON_SECRET:'local-test-secret'};
 const reader={execute:vi.fn(async(_statement:import('drizzle-orm').SQL)=>({rows:[{result:{status:'paused'}}]}))};
 expect((await runFarmV2RankMailSweep(reader,'Bearer wrong',h)).status).toBe(403);expect(reader.execute).not.toHaveBeenCalled();
 expect(await runFarmV2RankMailSweep(reader,'Bearer local-test-secret',h)).toEqual({status:200,body:{terraceHarmonyMail:{status:'paused'}}});
 expect(new PgDialect().sqlToQuery(reader.execute.mock.calls[0][0]).sql).toBe('select public.farm_v2_harmony_rank_mail_maintenance_v1() as result');
});
