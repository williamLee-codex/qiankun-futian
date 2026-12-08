import type { PoolConfig } from "pg";
import { readFileSync } from "node:fs";
import { farmPreviewBinding } from "./preview-binding.mjs";

/** Runtime only; migrations use a separate operator connection. Never log URLs. */
export function farmDatabaseConfig(env: NodeJS.ProcessEnv): PoolConfig {
  const preview = env.VERCEL_ENV === "preview";
  const connection = preview ? farmPreviewBinding(env)?.toString() : env.DATABASE_URL;
  if (!connection) throw new Error(preview ? "FARM_PREVIEW_DATABASE_ISOLATION_REQUIRED" : "FARM_DATABASE_URL_REQUIRED");
  let url: URL;
  try {
    url = new URL(connection);
  } catch {
    throw new Error("INVALID_FARM_DATABASE_CONFIG");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.pathname.slice(1) ||
    url.hash
  )
    throw new Error("INVALID_FARM_DATABASE_CONFIG");
  const production = env.NODE_ENV === "production";
  const max = Number(env.FARM_DB_POOL_MAX ?? (production ? "1" : "10"));
  if (!Number.isInteger(max) || max < 1 || max > (production ? 1 : 20))
    throw new Error("INVALID_FARM_POOL_LIMIT");
  const config: PoolConfig & { enableChannelBinding?: boolean } = {
    connectionString: url.toString(),
    max,
    connectionTimeoutMillis: 5000,
    // Reuse the one bounded connection across normal pauses between actions.
    // This is idle connection retention, not an open transaction timeout.
    idleTimeoutMillis: production ? 30000 : 5000,
    allowExitOnIdle: true,
    application_name: "farm_v2_api",
    // Server-side cancellation, including lock waits; not merely a client timer.
    options:
      "-c statement_timeout=15000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=8000",
  };
  if (preview) {
    config.enableChannelBinding = url.searchParams.get("channel_binding") === "require";
    url.search = "";
    config.connectionString = url.toString();
    config.ssl = { rejectUnauthorized: true };
  } else if (production) {
    if (!["session", "direct"].includes(env.FARM_DB_CONNECTION_MODE ?? ""))
      throw new Error("FARM_SESSION_CONNECTION_REQUIRED");
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      throw new Error("FARM_PRODUCTION_DATABASE_REQUIRED");
    const mode = url.searchParams.get("sslmode");
    if (mode && !["require", "verify-full", "verify-ca"].includes(mode))
      throw new Error("FARM_DATABASE_TLS_REQUIRED");
    if (
      url.searchParams.has("options") ||
      url.searchParams.has("ssl") ||
      url.searchParams.has("sslcert") ||
      url.searchParams.has("sslkey") ||
      url.searchParams.has("sslrootcert")
    )
      throw new Error("INVALID_FARM_DATABASE_TLS_CONFIG");
    // pg connectionString SSL parameters otherwise override explicit TLS options.
    url.searchParams.delete("sslmode");
    config.connectionString = url.toString();
    config.ssl = {
      rejectUnauthorized: true,
      ...(env.FARM_DB_CA_FILE
        ? { ca: readFileSync(env.FARM_DB_CA_FILE, "utf8") }
        : {}),
    };
  }
  return config;
}
