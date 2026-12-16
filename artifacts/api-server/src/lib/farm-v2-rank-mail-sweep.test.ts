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
