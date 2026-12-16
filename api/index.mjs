const e = process.env;
const originHost = e.VERCEL_URL ?? "";
const allowedHost = /^farm-v2-integration-release-c6f3778-[a-z0-9]+(?:-williamlee-codexs-projects)?\.vercel\.app$/;
let database;
try { database = new URL(e.DATABASE_URL ?? ""); } catch { /* the handler stays closed */ }
const isolated = e.VERCEL_ENV === "preview"
  && e.VERCEL_PROJECT_ID === "prj_yHLoOaazys2QKouxgRwWox4czYRy"
  && e.VERCEL_GIT_COMMIT_REF === "xiaowei/farm-v2-b10-browser-candidate-20261216"
  && e.FARM_V2_ENTRY_ENABLED === "0"
  && e.FARM_DB_CONNECTION_MODE === "direct"
  && allowedHost.test(originHost)
  && (database?.protocol === "postgres:" || database?.protocol === "postgresql:")
  && database.hostname === "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech"
  && database.pathname === "/neondb"
  && database.username === "farm_v2_runtime";
let application;
if (isolated) {
  e.NODE_ENV = "production";
  e.FARM_V2_ALLOWED_ORIGIN = "https://" + originHost;
  application = (await import("../artifacts/api-server/dist/serverless.mjs")).default;
}
export default function isolatedBrowserCandidate(req, res) {
  if (application) return application(req, res);
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_BROWSER_PREVIEW_NOT_CONFIGURED"}));
}
