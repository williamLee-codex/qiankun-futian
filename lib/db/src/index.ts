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

export const { pool, db } = createDatabaseConnection();

export * from "./schema";

/** Separate least-privilege connections for the attested friend release.
 * Does not alter the shared production wallet or default pool. */
export function createScopedFarmFriendReleaseConnection(dsn:string,role:string,host:string) {
  const u=new URL(dsn);
  if(!["postgresql:","postgres:"].includes(u.protocol)||decodeURIComponent(u.username)!==role||u.hostname!==host||
    !u.password||!u.hostname||["localhost","127.0.0.1","[::1]"].includes(u.hostname))
      throw new Error("FARM_FRIEND_BATCH_DISABLED");
  const config=farmDatabaseConfig({...process.env,NODE_ENV:"production",DATABASE_URL:dsn,
    FARM_DB_CONNECTION_MODE:"direct",FARM_DB_POOL_MAX:"1"});
  const scoped=new Pool(config);
  scoped.on("connect",c=>c.on("error",()=>console.error("FARM_FRIEND_SCOPED_CONNECTION_FAILED")));
  scoped.on("error",()=>console.error("FARM_FRIEND_SCOPED_POOL_FAILED"));
  return scoped;
}
