import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { PREMIUM_FORMATION_ID } from "../../../qiankun-farm/src/game/v2/formationCatalog";

it.skipIf(process.env.FARM_V2_RUN_LOCAL_FARMER_GROWTH !== "1")(
  "settles offline cycles once against real isolated PostgreSQL history",
  async () => {
    const url = "postgres://postgres@127.0.0.1:56440/farm_v2_chaos_qa";
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("FARM_V2_PLANTER_GROWTH_ENABLED", "1");
    vi.stubEnv("FARM_V2_TALISMAN_ENABLED", "0");
    const {pool} = await import("@workspace/db");
    const {ensureFarmV2PlayerInitialized} = await import("./farm-v2-init");
    const {settleFarmV2Farmer} = await import("./farm-v2-gameplay");
    const u=randomUUID(), h=3_600_000, t=Date.now()-12*h, now=t+11*h;
    const withBoost = {workshop:{activeFormation:PREMIUM_FORMATION_ID,
      formations:[{id:PREMIUM_FORMATION_ID,expiresAt:null}],
      pots:[{id:"fixture-gold",species:1,grade:"神",displayed:true,acquiredAt:t}],
      decor:[],materials:{},potGallery:{},decorGallery:{}}};
    const neutral = {};
    try {
      const {rows: [binding]} = await pool.query("select current_database() as db, inet_server_addr()::text as host, inet_server_port() as port");
      expect(binding).toMatchObject({db:"farm_v2_chaos_qa",host:"127.0.0.1/32",port:56440});
      await pool.query("update farm_v2_rewards.farmer_growth_config set is_active=false where singleton");
      await pool.query("insert into auth.users(id) values($1)", [u]);
      await ensureFarmV2PlayerInitialized({userId:u,now:t-30*24*h});
      await pool.query(`update farm_v2_player_state set effective_paid_crystals=999,
        warehouse_state=jsonb_set(jsonb_set(warehouse_state,'{workshop}',$2),'{seeds,1}','80')
        where user_id=$1`,[u,withBoost.workshop]);
      await pool.query("update farm_v2_land set lifecycle='GROWING',planted_quantity=20,planted_at=$2,matures_at=$3 where user_id=$1 and land_id=1", [u,new Date(t-5*h),new Date(t-h)]);
      await pool.query("update farm_v2_rewards.farmer_growth_config set is_active=true,active_from_ms=$1 where singleton", [t]);
      await pool.query(`insert into farm_v2_rewards.farmer_growth_event(user_id,epoch_ms,observed_ms,before_sources,after_sources)
        values($1,$2,$3,farm_v2_rewards.farmer_growth_sources($4::jsonb),farm_v2_rewards.farmer_growth_sources($5::jsonb)),
              ($1,$2,$6,farm_v2_rewards.farmer_growth_sources($5::jsonb),farm_v2_rewards.farmer_growth_sources($4::jsonb))`,
        [u,t,t+4*h,withBoost,neutral,t+8*h]);
      const requestId="farmer-history-native";
      const [a,b] = await Promise.all([
        settleFarmV2Farmer({userId:u,requestId,now}),
        settleFarmV2Farmer({userId:u,requestId,now}),
      ]);
      expect(a).toEqual(b);
      expect(a.creditedQuantity).toBe(92);
      expect(a.warehouse.seeds[1]).toBe(0);
      expect(a.warehouse.crops[1]).toBe(92);
      const {rows:[land]}=await pool.query("select planted_at,matures_at,planted_quantity,version from farm_v2_land where user_id=$1 and land_id=1",[u]);
      const planted=t+3*h+9_931_035+4*h;
      expect([+land.planted_at,+land.matures_at,land.planted_quantity,Number(land.version)]).toEqual([planted,planted+9_931_035,20,1]);
      const checked=await settleFarmV2Farmer({userId:u,requestId:requestId+"-reload",now});
      expect(checked.creditedQuantity).toBe(0);
      expect(checked.warehouse.crops[1]).toBe(92);
      const {rows:[events]}=await pool.query("select count(*)::int n from farm_v2_rewards.farmer_growth_event where user_id=$1",[u]);
      expect(events.n).toBe(2);
      await pool.query("update farm_v2_rewards.farmer_growth_config set is_active=false where singleton");
    } finally {
      await pool.end();
      vi.unstubAllEnvs();
    }
  },20000,
);
