const e = process.env;
const production = e.VERCEL_ENV === "production" &&
  e.VERCEL_PROJECT_ID === "prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL";
function designatedPreview() {
  if (e.VERCEL_ENV !== "preview" ||
      e.VERCEL_PROJECT_ID !== "prj_yHLoOaazys2QKouxgRwWox4czYRy" ||
      e.VERCEL_GIT_COMMIT_REF !== "integrate/farm-v2-unified-20261217" ||
      e.FARM_V2_ENTRY_ENABLED !== "0" ||
      e.FARM_V2_ATOMIC_POT_ENABLED !== "0" ||
      e.FARM_DB_CONNECTION_MODE !== "direct") return false;
  try {
    const url = new URL(e.DATABASE_URL ?? "");
    return ["postgres:", "postgresql:"].includes(url.protocol)
      && url.hostname === "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech"
      && (!url.port || url.port === "5432") && url.pathname === "/neondb"
      && url.username === "farm_v2_runtime" && Boolean(url.password) && !url.hash
      && [...url.searchParams.keys()].every(k => ["sslmode", "channel_binding"].includes(k))
      && url.searchParams.getAll("sslmode").length === 1
      && ["require", "verify-full"].includes(url.searchParams.get("sslmode"))
      && url.searchParams.getAll("channel_binding").length <= 1
      && (!url.searchParams.has("channel_binding") || url.searchParams.get("channel_binding") === "require");
  } catch { return false; }
}
const load = production || designatedPreview();
const app = load ? (await import("../dist/serverless.mjs")).default : undefined;
export default function farmRelease(req, res) {
  if (app) return app(req, res);
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_RELEASE_ENVIRONMENT_NOT_CONFIGURED"}));
}
