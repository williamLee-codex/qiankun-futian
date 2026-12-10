import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const isolated = process.env.FARM_SUANNI_TEST_DATABASE_URL;
const actor = "00000000-0000-4000-8000-000000000071";
const target = "00000000-0000-4000-8000-000000000072";
const land = 2;

describe.skipIf(!isolated)("locked Farm borrow with actual PostgreSQL", () => {
  let storage: typeof import("@workspace/db");
  let execute: typeof import("./farm-v2-friend-actions").mutateFarmV2Friend;
  let context: typeof import("./farm-v2-authority-context").farmAuthorityContext;
  beforeAll(async () => {
    const url = new URL(isolated!);
    if (url.hostname !== "127.0.0.1" || url.port !== "57547" || url.pathname !== "/farm_v2_suanni_qa" ||
        url.username !== "farm_suanni_qa" || url.password || url.search) throw new Error("LOOPBACK_SYNTHETIC_DB_REQUIRED");
    vi.stubEnv("DATABASE_URL",url.href);
    vi.stubEnv("FARM_V2_TALISMAN_ENABLED","0");
    storage = await import("@workspace/db");
    const rows = (await storage.pool.query("select current_database() as db, host(inet_server_addr()) as host, current_user as role_name")).rows;
    expect(rows).toEqual([{db:"farm_v2_suanni_qa", host:"127.0.0.1", role_name:"farm_suanni_qa"}]);
    execute=(await import("./farm-v2-friend-actions")).mutateFarmV2Friend;
    context=(await import("./farm-v2-authority-context")).farmAuthorityContext;
  });
  afterAll(async () => { if(storage)await storage.pool.end();vi.unstubAllEnvs(); });
  async function fixture(name: string, targetPet: {owned: string[];activePetId: string|null;activeUntil: number|null}) {
    await storage.pool.query("delete from farm_v2_mutation where user_id=$1",[actor]);
    const ownerWarehouse = { crops:{1:0,2:0,3:0,4:0,5:0,6:0}, seeds:{1:0,2:0,3:0,4:0,5:0,6:0} };
    const state = await storage.pool.query(`INSERT INTO farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
      VALUES ($1, now()-interval '10 days', '{}', $3::jsonb, '{}', '{"owned":[],"activePetId":null,"activeUntil":null}', '{}'),
             ($2, now()-interval '10 days', '{}', $3::jsonb, '{}', $4::jsonb, '{}')
      ON CONFLICT(user_id) DO UPDATE SET warehouse_state=excluded.warehouse_state,pet_state=excluded.pet_state`,[actor,target,JSON.stringify(ownerWarehouse),JSON.stringify(targetPet)]);
    expect(state.rowCount).toBe(2);
    await storage.pool.query(`INSERT INTO farm_v2_land(user_id,land_id,lifecycle,access_active,planted_quantity,planted_at,matures_at)
      VALUES ($1,2,'MATURE',true,10,now()-interval '2 days',now()-interval '2 hours')
      ON CONFLICT(user_id,land_id) DO UPDATE SET lifecycle=excluded.lifecycle,access_active=true,planted_quantity=10,
        planted_at=excluded.planted_at,matures_at=excluded.matures_at,version=0`,[target]);
    const operationId=randomUUID(), targetLease=randomUUID();
    await storage.pool.query("insert into farm_v2_authorization_attempt(id,user_id,request_id,action,state) values ($1,$2,$3,'BORROW','OPEN'),($4,$5,$3,'BORROW','OPEN')",[operationId,actor,name,targetLease,target]);
    return () => context.run({
      operationId,userId:actor,qualification:0,targetQualification:0,
      participants:[{operationId,userId:actor},{operationId:targetLease,userId:target}],
    },()=>execute({userId:actor,targetId:target,landId:land,kind:"BORROW",requestId:name}));
  }
  const spirit = "辟邪狻猊";
  it.each([
    ["active",true,60_000,2],
    ["expired",true,-60_000,3],
    ["never fed",true,null,3],
    ["not owned",false,60_000,3],
  ] as const)("settles %s guard exactly once",(async (name, owns, offset, expected) => {
    const perform=await fixture("suanni-"+name.replaceAll(" ","-"),{
      owned:owns?[spirit]:[],activePetId:spirit,activeUntil:offset===null?null:Date.now()+offset,
    });
    const [a,b]=await Promise.all([perform(),perform()]);
    expect(a.successful).toBe(true);expect(a).toEqual(b);
    const {rows}=await storage.pool.query(`select
      (select planted_quantity from farm_v2_land where user_id=$2 and land_id=2) as remaining,
      (select (warehouse_state#>>'{crops,2}')::int from farm_v2_player_state where user_id=$1) as gained,
      (select count(*)::int from farm_v2_mutation where user_id=$1 and transaction_state='COMPLETED') as settled`,[actor,target]);
    expect(rows).toEqual([{remaining:10-expected,gained:expected,settled:1}]);
  }));
});
