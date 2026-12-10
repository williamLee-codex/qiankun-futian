import { afterEach, expect, it, vi } from "vitest";
import { createFarmerState } from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";

const local = process.env.FARM_FIXED_SPIRIT_QA_DATABASE_URL;
const uid = "00000000-0000-4000-8000-000000000079";
const H = 3600000;
afterEach(() => vi.unstubAllEnvs());
it.skipIf(!local)("offline production-shaped worker uses server history in one real PostgreSQL settlement", async () => {
  const remote=new URL(local!);
  if (remote.hostname!=="127.0.0.1" || remote.port!=="57551" || remote.pathname!=="/farm_v2_farmer_spirit_qa" ||
      remote.username!=="farm_history_qa" || remote.password || remote.search) throw new Error("ISOLATED_SPIRIT_WORKER_QA_ONLY");
  const now=Date.now();
  const start=now-13*H;
  vi.stubEnv("DATABASE_URL",remote.href);
  vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_ENABLED","1");
  vi.stubEnv("FARM_V2_ADDITIVE_HARVEST_FROM_MS",String(start));
  vi.stubEnv("FARM_V2_SPIRIT_YIELD_ENABLED","1");
  vi.stubEnv("FARM_V2_PLANTER_GROWTH_ENABLED","0");
  vi.stubEnv("FARM_V2_FRIEND_BONUS_ENABLED","0");
  vi.stubEnv("FARM_V2_TALISMAN_ENABLED","0");
  const {pool}=await import("@workspace/db");
  try {
    const who=(await pool.query("select current_database() as db, host(inet_server_addr()) as host")).rows[0];
    expect(who).toEqual({db:"farm_v2_farmer_spirit_qa",host:"127.0.0.1"});
    await pool.query("UPDATE farm_v2_rewards.farmer_spirit_config SET capture_enabled=true,active_from_ms=$1",[start]);
    await pool.query("UPDATE farm_v2_rewards.farmer_growth_config SET is_active=true,active_from_ms=$1",[start]);
    const dog={pet:"尋星犬",untilMs:start+8*H};
    const qilin={pet:"乾坤麒麟",untilMs:now+H};
    const warehouse=createEmptyFarmWarehouse();
    warehouse.seeds[1]=80;
    const farmer={...createFarmerState(),entitled:true,enabledByLand:{1:true,2:false,3:false,4:false,5:false,6:true}};
    await pool.query(`INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,effective_paid_crystals,
      access_state,warehouse_state,mission_state,pet_state,farmer_state)
      VALUES($1,$2,999,'{}',$3::jsonb,'{}',$4::jsonb,$5::jsonb)`,[uid,new Date(start-10*24*H),JSON.stringify(warehouse),
      JSON.stringify({owned:["乾坤麒麟"],activePetId:"乾坤麒麟",activeUntil:qilin.untilMs}),JSON.stringify(farmer)]);
    await pool.query(`INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at)
      SELECT $1,x,CASE WHEN x IN(1,6) THEN 'GROWING' ELSE 'LOCKED' END,x IN(1,6),
      CASE WHEN x=1 THEN 20 WHEN x=6 THEN 1 ELSE 0 END,
      CASE WHEN x IN(1,6) THEN $2::timestamptz END,CASE WHEN x=1 THEN $3::timestamptz WHEN x=6 THEN $4::timestamptz END
      FROM generate_series(1,6)x`,[uid,new Date(start),new Date(start+4*H),new Date(start+12*H)]);
    // Synthetic dated transitions emulate real history captured by the SQL trigger.
    await pool.query(`INSERT INTO farm_v2_rewards.farmer_spirit_event(user_id,epoch_ms,observed_ms,before_spirit,after_spirit)
      VALUES($1,$2,$3,$4::jsonb,$5::jsonb)`,[uid,start,start+9*H,JSON.stringify(dog),JSON.stringify(qilin)]);
    const {settleFarmV2Farmer}=await import("./farm-v2-gameplay");
    const input={userId:uid,requestId:"farmer-fixed-spirit-stable",now};
    const [a,b]=await Promise.all([settleFarmV2Farmer(input),settleFarmV2Farmer(input)]);
    expect(a).toEqual(b);
    expect(a.creditedQuantity).toBe(66);
    expect(a.harvestCarry).toMatchObject([{landId:1,creditedQuantity:65,carryOut:0},{landId:6,creditedQuantity:1,carryOut:0}]);
    const persisted=(await pool.query(`SELECT
      (SELECT warehouse_state#>>'{crops,1}' FROM farm_v2_player_state WHERE user_id=$1) AS c1,
      (SELECT warehouse_state#>>'{crops,6}' FROM farm_v2_player_state WHERE user_id=$1) AS c6,
      (SELECT count(*)::int FROM farm_v2_mutation WHERE user_id=$1 AND transaction_state='COMPLETED') AS transactions`,[uid])).rows[0];
    expect(persisted).toEqual({c1:"65",c6:"1",transactions:1});
  } finally { await pool.end(); }
});
