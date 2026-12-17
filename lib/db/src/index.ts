import {farmFriendQaConnectionConfig,type FarmFriendQaRole} from "./farm-friend-qa-connection";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { farmDatabaseConfig } from "./connection-config";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export function createDatabaseConnection(
  options: Omit<pg.PoolConfig, "connectionString"> = {},
) {
  const config = farmDatabaseConfig(process.env);
  const pool = new Pool({
    ...config,
    ...options,
    // Production callers cannot raise pool limits or weaken TLS/timeouts.
    ...(process.env.NODE_ENV === "production"
      ? { ssl: config.ssl, max: 1, options: config.options }
      : {}),
  });
  // pg removes failed clients itself. Active-client and idle-pool error
  // listeners keep a broken connection from crashing the API after rollback.
  // Do not log the driver error: it may contain connection details.
  pool.on("connect", (client) => {
    client.on("error", () => console.error("PG_CONNECTION_FAILED"));
  });
  pool.on("error", () => console.error("PG_POOL_IDLE_CONNECTION_FAILED"));
  return { pool, db: drizzle(pool, { schema }) };
}

/** Keeps candidate pool sizes separate from the one-client production pool. */
export function createDedicatedFarmFriendQaConnection(role:FarmFriendQaRole) {
  const config=farmFriendQaConnectionConfig(process.env,role);
  if(!config)return null;
  const scopedPool=new Pool(config);
  // These diagnostics must never include the driver's connection metadata.
  scopedPool.on("connect",(c)=>c.on("error",()=>console.error("FARM_QA_CLIENT_ERROR")));
  scopedPool.on("error",()=>console.error("FARM_QA_POOL_ERROR"));
  return {pool:scopedPool,db:drizzle(scopedPool,{schema})};
}

export const { pool, db } = createDatabaseConnection();

export * from "./schema";
