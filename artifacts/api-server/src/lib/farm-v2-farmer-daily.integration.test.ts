import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const TEST_URL = process.env.FARM_V2_FARMER_DAILY_TEST_URL;
const WHO = "00000000-0000-4000-8000-000000000001";
const HOUR = 3_600_000;

describe.skipIf(!TEST_URL)("farmer daily rewards on native isolated postgres", () => {
  let pool: typeof import("@workspace/db").pool;
  let settle: typeof import("./farm-v2-gameplay").settleFarmV2Farmer;
  const activityCounts = async () => (await pool.query(`
    SELECT event_type, count(*)::int n, sum(quantity)::int qty, count(distinct species)::int kinds
    FROM public.farm_v2_activity_event WHERE user_id=$1 GROUP BY event_type ORDER BY event_type`, [WHO])).rows;
  beforeAll(async () => {
    const url = new URL(TEST_URL!);
    if (url.hostname !== "127.0.0.1" || url.port !== "57613" || url.pathname !== "/farm_v2_farmer_activity_qa")
      throw new Error("FARMER_DAILY_ISOLATED_TEST_ONLY");
    vi.stubEnv("DATABASE_URL", url.toString());
    vi.stubEnv("FARM_V2_TALISMAN_ENABLED", "0");
    ({ pool } = await import("@workspace/db"));
    ({ settleFarmV2Farmer: settle } = await import("./farm-v2-gameplay"));
  });
  afterAll(async () => {
    if (pool) await pool.end();
    vi.unstubAllEnvs();
  });

  it("credits actual server commits once across login retries, rollover, and failure", async () => {
    const { rows } = await pool.query(`SELECT floor(extract(epoch FROM
        ((public.farm_v2_activity_day_key()::timestamp + interval '5h') AT TIME ZONE 'Asia/Taipei'))*1000) AS start_ms`);
    const start = Number(rows[0].start_ms);
    const now = start + 60_000;
    if (now > Date.now()) throw new Error("run after the first minute of the Taipei day");
    const farmer = { entitled: true, enabledByLand: {1:true,2:true,3:false,4:false,5:false,6:false} };
    const warehouse = { seeds:{1:40,2:10,3:0,4:0,5:0,6:0}, crops:{1:0,2:0,3:0,4:0,5:0,6:0} };
    await pool.query(`INSERT INTO public.farm_v2_player_state
      (user_id,first_farm_entered_at,effective_paid_crystals,access_state,warehouse_state,mission_state,pet_state,farmer_state)
      VALUES($1,to_timestamp($2/1000.0),999,'{}',$3,'{}','{"owned":[]}',$4)`, [WHO, start-8*24*HOUR, warehouse, farmer]);
    await pool.query(`INSERT INTO public.farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at)
      SELECT $1,n, CASE WHEN n<=2 THEN 'GROWING' ELSE 'EMPTY' END,n<=2,
      CASE n WHEN 1 THEN 20 WHEN 2 THEN 7 ELSE 0 END,
      CASE n WHEN 1 THEN to_timestamp(($2::bigint-28800000+1)/1000.0)
             WHEN 2 THEN to_timestamp(($2::bigint-21600000+1)/1000.0) END,
      CASE n WHEN 1 THEN to_timestamp(($2::bigint-14400000+1)/1000.0)
             WHEN 2 THEN to_timestamp(($2::bigint+1)/1000.0) END
      FROM generate_series(1,6) AS n`, [WHO,start]);

    const cmd = { userId:WHO, requestId:"farmer-native", now };
    const [first,replay] = await Promise.all([settle(cmd),settle(cmd)]);
    expect(replay).toEqual(first);
    expect(first.creditedQuantity).toBe(47); // prior harvest still enters warehouse
    expect(await activityCounts()).toEqual([
      {event_type:"harvest",n:2,qty:27,kinds:2},
      {event_type:"plant",n:2,qty:30,kinds:2},
    ]);
    expect((await settle({...cmd,requestId:"farmer-concurrent-next"})).farmerActivity).toEqual([]);
    expect((await pool.query("SELECT count(*)::int n FROM public.farm_v2_activity_claim WHERE user_id=$1",[WHO])).rows[0].n).toBe(0);
    await pool.query(`UPDATE public.farm_v2_land SET lifecycle='MATURE',matures_at=to_timestamp(($2::bigint+1)/1000.0) WHERE user_id=$1 AND land_id=1`,[WHO,start]);
    const before = await activityCounts();
    const playerBefore = (await pool.query("SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=$1",[WHO])).rows;
    await pool.query(`
      CREATE FUNCTION public.farmer_daily_test_force_rollback() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN IF NEW.request_id='forced-failure' AND NEW.transaction_state='COMPLETED'
      THEN RAISE EXCEPTION 'TEST_FARMER_TX_ROLLBACK'; END IF; RETURN NEW; END $f$;
      CREATE TRIGGER zz_farmer_daily_abort AFTER UPDATE OF transaction_state ON public.farm_v2_mutation
      FOR EACH ROW EXECUTE FUNCTION public.farmer_daily_test_force_rollback();
    `);
    await expect(settle({...cmd,requestId:"forced-failure"})).rejects.toMatchObject({cause:{message:"TEST_FARMER_TX_ROLLBACK"}});
    expect(await activityCounts()).toEqual(before);
    expect((await pool.query("SELECT warehouse_state FROM public.farm_v2_player_state WHERE user_id=$1",[WHO])).rows).toEqual(playerBefore);
    expect((await pool.query("SELECT 1 FROM public.farm_v2_mutation WHERE user_id=$1 AND request_id='forced-failure'",[WHO])).rowCount).toBe(0);
  });
});
