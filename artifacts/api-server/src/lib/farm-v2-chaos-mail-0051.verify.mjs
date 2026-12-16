import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import { createOrdinaryChaosMailbox, createFarmPlanterRewards } from "./farm-v2-chaos-mail-0051.ts";
test("ordinary and planter sweep dispatch to separate bounded native routines", async ()=>{
 const sql=[];
 const query=async (q,p)=>{sql.push([q,p]); return {rows:[q.includes("to_regprocedure")?{allowed:true,installed:true,enabled:true}:{result:{status:q.includes("ordinary")?"inbox":"ready",processed:1,failed:0}}]};};
 assert.equal((await createOrdinaryChaosMailbox(query).sweep()).status,"inbox");
 assert.equal((await createFarmPlanterRewards(query).sweepChaosInbox()).status,"ready");
 assert.ok(sql[1][0].includes("sweep_ordinary_chaos_inbox(5)"));
 assert.ok(sql[3][0].includes("sweep_chaos_crystal_inbox(5)"));
});
test("unauthenticated sync never queries and native settlement receives the authenticated actor",async ()=>{
 let calls=[];
 const reward=createFarmPlanterRewards(async (q,p)=>{calls.push([q,p]);return {rows:[{enabled:true,result:{status:"ready", displayedGrade:null,cycleRewards:null,remainingActiveMs:2592000000,completedCycles:0,pendingCycles:0,deliveredCycles:0,mailDelivery:"active"}}]};});
 await assert.rejects(reward.settleChaos(""), /AUTH_REQUIRED/);
 assert.equal(calls.length,0);
 assert.equal((await reward.settleChaos("actor")).mailDelivery,"active");
 assert.match(calls[1][0],/settle_chaos_crystal\(\$1,false\)/);
 assert.deepEqual(calls[1][1],["actor"]);
});
test("cron path precedes user auth; sync is installed after launch identity",()=>{
 const s=readFileSync(new URL("../routes/farm-v2.ts",import.meta.url),"utf8");
 const auth=s.indexOf('router.use("/farm/v2", requireFarmV2LaunchIdentity)');
 assert.ok(s.indexOf('router.get("/farm/v2/chaos/mail/sweep"')<auth);
 assert.ok(s.indexOf('router.post("/farm/v2/chaos-crystal/sync"')>auth);
 assert.ok(s.includes("chaosTimingSafeEqual(expected, provided)"));
});
