import { afterEach, expect, it, vi } from "vitest";
import { createFarmerState } from "../../../qiankun-farm/src/game/v2/farmerRuntime";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";

const local = process.env.FARM_FIXED_SPIRIT_QA_DATABASE_URL;
const uid = "00000000-0000-4000-8000-000000000079";
const H = 3600000;
afterEach(() => vi.unstubAllEnvs());
it.skipIf(!local)("offline and manual harvest use verified spirit effects and commit once in PostgreSQL", async () => {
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
    // Existing daily activity must keep recording raw successful batches,
    // never the result inflated by spirit yield or a duplicate request.
    const activity = a.farmerActivity;
    expect(activity.filter(event => event.event === "harvest" && event.species === 1).map(e => e.quantity)).toEqual([20, 20, 20]);
    expect(activity.filter(event => event.event === "plant" && event.species === 1)).toHaveLength(3);
    expect(a.harvestCarry).toMatchObject([{landId:1,creditedQuantity:65,carryOut:0},{landId:6,creditedQuantity:1,carryOut:0}]);
    const persisted=(await pool.query(`SELECT
      (SELECT warehouse_state#>>'{crops,1}' FROM farm_v2_player_state WHERE user_id=$1) AS c1,
      (SELECT warehouse_state#>>'{crops,6}' FROM farm_v2_player_state WHERE user_id=$1) AS c6,
      (SELECT count(*)::int FROM farm_v2_mutation WHERE user_id=$1 AND transaction_state='COMPLETED') AS transactions`,[uid])).rows[0];
    expect(persisted).toEqual({c1:"65",c6:"1",transactions:1});
    // Existing inventory is synthetic. The same authoritative owner harvest is
    // run via concurrent requests to prove that fractional carry is not duplicated.
    const manualOwner = "00000000-0000-4000-8000-000000000080";
    const plantedAt = now - 2 * H;
    const manualWarehouse = {
      ...createEmptyFarmWarehouse(),
      harvestSettlementV1: {
        batchByLand: Object.fromEntries([1, 2, 5, 6].map(id => [id, { plantedAt, planterPercent: 0 }])),
        carryByLand: { 1: 95 },
      },
    };
    const companion = (name: string, activeUntil: number) =>
      JSON.stringify({ owned: [name], activePetId: name, activeUntil });
    await pool.query(
      `INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,effective_paid_crystals,
        access_state,warehouse_state,mission_state,pet_state,farmer_state)
        VALUES($1,$2,799,'{}',$3::jsonb,'{}',$4::jsonb,'{}')`,
      [manualOwner, new Date(start - 10 * 24 * H), JSON.stringify(manualWarehouse), companion("尋星犬", now + H)],
    );
    await pool.query(
      `INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at)
        SELECT $1,id,'MATURE',true,CASE WHEN id=6 THEN 1 ELSE 3 END,$2::timestamptz,$3::timestamptz
        FROM unnest(ARRAY[1,2,5,6]) AS id`,
      [manualOwner, new Date(plantedAt), new Date(now - H)],
    );
    const { harvestFarmV2Land } = await import("./farm-v2-harvest");
    const harvest = (landId: number) =>
      harvestFarmV2Land({ userId: manualOwner, landId, requestId: `fixed-yield-manual-${landId}`, now: new Date(now) });
    const [manual, retry] = await Promise.all([harvest(1), harvest(1)]);
    expect(retry.harvestCarry).toEqual(manual.harvestCarry);
    expect(manual.harvestCarry).toEqual({ landId: 1, cropHundredths: 330, carryIn: 95, carryOut: 25, creditedQuantity: 4 });
    await pool.query("UPDATE public.farm_v2_player_state SET pet_state=$1::jsonb WHERE user_id=$2",
      [companion("乾坤麒麟", now + H), manualOwner]);
    expect((await harvest(5)).harvestCarry).toMatchObject({ cropHundredths: 345, carryOut: 45, creditedQuantity: 3 });
    expect((await harvest(6)).harvestCarry).toMatchObject({ cropHundredths: 100, carryOut: 0, creditedQuantity: 1 });
    await pool.query("UPDATE public.farm_v2_player_state SET pet_state=$1::jsonb WHERE user_id=$2",
      [companion("乾坤麒麟", now), manualOwner]);
    expect((await harvest(2)).harvestCarry).toMatchObject({ cropHundredths: 300, carryOut: 0, creditedQuantity: 3 });
    const settled = (await pool.query(`SELECT warehouse_state#>>'{crops,1}' AS first_land,
      warehouse_state#>>'{harvestSettlementV1,carryByLand,1}' AS carry,
      (SELECT count(*)::int FROM farm_v2_mutation WHERE user_id=$1 AND request_id='fixed-yield-manual-1') AS requests
      FROM farm_v2_player_state WHERE user_id=$1`, [manualOwner])).rows[0];
    expect(settled).toEqual({ first_land: "4", carry: "25", requests: 1 });
    // A catch-up can contain legacy and fractional batches of the same field.
    // The player-facing count must equal what was deposited, not only the newer batch.
    const mixed = "00000000-0000-4000-8000-000000000081";
    const mixedWarehouse = createEmptyFarmWarehouse();
    mixedWarehouse.seeds[1] = 20;
    await pool.query(`INSERT INTO public.farm_v2_player_state(user_id,first_farm_entered_at,effective_paid_crystals,
        access_state,warehouse_state,mission_state,pet_state,farmer_state)
        VALUES($1,$2,999,'{}',$3::jsonb,'{}',$4::jsonb,$5::jsonb)`,
      [mixed, new Date(start - 10 * 24 * H), JSON.stringify(mixedWarehouse),
        companion("尋星犬", now + H), JSON.stringify(farmer)]);
    await pool.query(`INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at)
        SELECT $1,x,CASE WHEN x=1 THEN 'GROWING' ELSE 'LOCKED' END,x=1,CASE WHEN x=1 THEN 20 ELSE 0 END,
          CASE WHEN x=1 THEN $2::timestamptz END,CASE WHEN x=1 THEN $3::timestamptz END
        FROM generate_series(1,6) AS x`,
      [mixed, new Date(start - H), new Date(start + H)]);
    const mixedResult = await settleFarmV2Farmer({userId: mixed, requestId:"mixed-carry-receipt", now: start + 6 * H});
    expect(mixedResult.creditedQuantity).toBe(42);
    expect(mixedResult.warehouse.crops[1]).toBe(42);
    expect(mixedResult.harvestCarry).toMatchObject([{landId:1, creditedQuantity:42, carryOut:0}]);

  } finally { await pool.end(); }
});
