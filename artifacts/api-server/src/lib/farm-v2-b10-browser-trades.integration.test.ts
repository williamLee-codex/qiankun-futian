import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

const dbUrl = process.env.FARM_B10_BROWSER_TRADES_DB;
describe.skipIf(!dbUrl)("B10 browser transactions on disposable PostgreSQL", () => {
  it("settles desktop and mobile sow and harvest receipts once", async () => {
    const endpoint = new URL(dbUrl!);
    if (endpoint.hostname !== "127.0.0.1" || endpoint.pathname !== "/farm_v2_b10_browser_trades" ||
      endpoint.username !== "farm_b10_browser_test") throw Error("DISPOSABLE_BROWSER_DATABASE_REQUIRED");
    vi.stubEnv("DATABASE_URL", dbUrl);
    vi.stubEnv("FARM_V2_MANUAL_HARVEST_0051","0");
    vi.stubEnv("FARM_V2_LINLANG_DISPLAY_ENABLED","0");
    vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED","0");
    const { pool } = await import("@workspace/db");
    const { ensureFarmV2PlayerInitialized } = await import("./farm-v2-init");
    const { sowFarmV2Land } = await import("./farm-v2-sow");
    const { harvestFarmV2Land } = await import("./farm-v2-harvest");
    const express = (await import("express")).default;
    const { chromium } = await import(pathToFileURL(process.env.FARM_B10_LOCAL_PLAYWRIGHT!).href);
    const id = randomUUID();
    const launch = randomUUID();
    const token = "fvs1."+randomUUID();
    let server: import("node:http").Server | undefined;
    let browser: any;
    try {
      await pool.query(`
        CREATE TABLE farm_v2_player_state(user_id text primary key,first_farm_entered_at timestamptz,effective_paid_crystals integer not null default 0,access_state jsonb not null,warehouse_state jsonb not null,mission_state jsonb not null,pet_state jsonb not null,farmer_state jsonb not null,chaos_seed_state jsonb,updated_at timestamptz default now());
        CREATE TABLE farm_v2_land(user_id text,land_id integer,lifecycle text,access_active boolean,planted_quantity integer default 0,planted_at timestamptz,matures_at timestamptz,version bigint default 0,primary key(user_id,land_id));
        CREATE TABLE farm_v2_mutation(user_id text,request_id text,action text not null,response jsonb,transaction_state text not null default 'PENDING',wallet_direction text,wallet_currency text,wallet_amount integer,wallet_transaction jsonb,failure_code text,updated_at timestamptz default now(),created_at timestamptz default now(),primary key(user_id,request_id));
      `);
      await ensureFarmV2PlayerInitialized({userId:id, now:Date.now()-10*86400000});
      await pool.query("update farm_v2_player_state set warehouse_state=jsonb_set(warehouse_state,'{seeds,1}','40') where user_id=$1",[id]);
      const app=express();
      app.use(express.json());
      app.post("/api/farm/v2/session",(req,res)=>{
        if(req.header("authorization")!=="Bearer "+launch) return void res.sendStatus(401);
        res.json({userId:id,sessionToken:token,reauthenticateUrl:"http://127.0.0.1/login"});
      });
      app.use("/api/farm/v2",(req,res,next)=>{
        if(req.header("authorization")!=="Bearer "+token) return void res.sendStatus(401);
        next();
      });
      app.get("/api/farm/v2/state",async(_req,res)=>res.json(await ensureFarmV2PlayerInitialized({userId:id})));
      app.get("/api/farm/v2/capabilities",(_req,res)=>res.json({linlang:{}}));
      app.get("/api/farm/v2/tasks",(_req,res)=>res.json({status:"legacy"}));
      app.post("/api/farm/v2/lands/1/:action",async (req,res)=>{
        const action=req.params.action, rid=req.header("x-request-id")??"";
        if(!rid || !["sow","harvest"].includes(action)) return void res.sendStatus(400);
        try {
          res.json(await (action==="sow"?sowFarmV2Land:harvestFarmV2Land)({userId:id,landId:1,requestId:rid}));
        } catch(e) {
          res.status(409).json({error:e instanceof Error?e.message:"TRANSACTION_FAILED"});
        }
      });
      app.use(express.static(resolve("artifacts/qiankun-farm/dist/public")));
      await new Promise<void>((ready,reject)=>{server=app.listen(0,"127.0.0.1",ready);server.once("error",reject);});
      const address=server!.address() as import("node:net").AddressInfo;
      const origin="http://127.0.0.1:"+address.port;
      browser=await chromium.launch({headless:true,executablePath:process.env.FARM_B10_LOCAL_CHROME});
      for(const [index,viewport] of [{width:1366,height:768},{width:393,height:852}].entries()){
        const page=await browser.newPage({viewport});
        page.setDefaultTimeout(12000);
        await page.route("**/*",(route:any)=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
        const entry=origin+"/?launchToken="+encodeURIComponent(launch);
        await page.goto(entry);
        const plot=page.locator('button[data-farm-plot="1"]');
        await plot.waitFor();
        const click=async (operation:string)=>{
          const pending=page.waitForResponse((r:any)=>new URL(r.url()).pathname==="/api/farm/v2/lands/1/"+operation&&r.request().method()==="POST");
          await plot.click();
          const response=await pending;
          const body=await response.json();
          expect(response.status(),JSON.stringify(body)).toBe(200);
          const key=response.request().headers()["x-request-id"];
          expect(key).toBeTruthy();
          const replay=await fetch(origin+"/api/farm/v2/lands/1/"+operation,{method:"POST",headers:{authorization:"Bearer "+token,"x-request-id":key}});
          expect(replay.status).toBe(200);
          expect(await replay.json()).toEqual(body);
          return body;
        };
        const sow=await click("sow");
        expect(sow.warehouse.seeds[1]).toBe(20-index*20);
        // Age the approved test plot, not real time or any hosted player.
        await pool.query("update farm_v2_land set planted_at=now()-interval '5 hours',matures_at=now()-interval '1 minute' where user_id=$1 and land_id=1 and lifecycle='GROWING'",[id]);
        await page.goto(entry);
        await page.locator(".farm-v2-land.ready [data-farm-plot='1']").waitFor();
        const harvest=await click("harvest");
        expect(harvest.creditedQuantity).toBe(20);
        expect(harvest.warehouse.crops[1]).toBe((index+1)*20);
        await page.close();
      }
      const {rows:[s]}=await pool.query("select count(*)::int n,min(transaction_state) state from farm_v2_mutation where user_id=$1",[id]);
      expect(s).toEqual({n:4,state:"COMPLETED"});
      console.log("B10_BROWSER_TRADE_PASS desktop=true mobile=true receipts=4 replay_no_duplicate=true seeds=0 crops=40");
    } finally {
      if(browser) await browser.close();
      if(server){server.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));}
      await pool.end();
      vi.unstubAllEnvs();
    }
  },90000);
});
