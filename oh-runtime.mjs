const MAX_WINDOW_MS = 110 * 60_000;
const FARM_HOST = /^farm-v2-integration-release-c6f3778-[a-z0-9]+(?:-williamlee-codexs-projects)?\.vercel\.app$/;
const CORE_ORIGIN = /^https:\/\/farm-v2-test-core-20261216-[a-z0-9]+-williamlee-codexs-projects\.vercel\.app$/;
const DB_HOST = "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
const PROJECT = "prj_yHLoOaazys2QKouxgRwWox4czYRy";
const BRANCH = "xiaowei/farm-v2-oh-fixed664-native-read-preview-20261217";

export function resolveOhPreviewRuntime(env, now = Date.now()) {
  const deadline = Date.parse(env.FARM_V2_OH_UNTIL ?? "");
  const farm = env.VERCEL_URL ?? "";
  const core = env.FARM_V2_OH_CORE_ORIGIN ?? "";
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_PROJECT_ID !== PROJECT || env.VERCEL_GIT_COMMIT_REF !== BRANCH ||
      env.FARM_V2_ENTRY_ENABLED !== "0" || env.FARM_V2_ATOMIC_POT_ENABLED !== "0" ||
      env.FARM_DB_CONNECTION_MODE !== "direct" || !FARM_HOST.test(farm) || !CORE_ORIGIN.test(core) ||
      !/^[a-f0-9]{64}$/.test(env.FARM_V2_BRIDGE_SHARED_SECRET ?? "") ||
      env.FARM_V2_PLATFORM_AUTOMATION_SECRET || !Number.isFinite(deadline) || deadline <= now ||
      deadline - now > MAX_WINDOW_MS) return null;
  try {
    const db = new URL(env.DATABASE_URL ?? "");
    if (!["postgres:", "postgresql:"].includes(db.protocol) || db.hostname !== DB_HOST || db.pathname !== "/neondb" ||
        (db.port && db.port !== "5432") || db.username !== "farm_v2_runtime" || !db.password || db.hash ||
        [...db.searchParams.keys()].some(key => !["sslmode", "channel_binding"].includes(key)) ||
        db.searchParams.getAll("sslmode").length !== 1 || !["require","verify-full"].includes(db.searchParams.get("sslmode")) ||
        db.searchParams.getAll("channel_binding").length > 1 ||
        (db.searchParams.has("channel_binding") && db.searchParams.get("channel_binding") !== "require")) return null;
  } catch { return null; }
  return { origin: "https://" + farm, core, deadline };
}
