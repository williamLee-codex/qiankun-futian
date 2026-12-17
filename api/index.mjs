import { resolveOhPreviewRuntime } from "../oh-runtime.mjs";

const e = process.env;
const runtime = resolveOhPreviewRuntime(e);
let application;
if (runtime) {
  // This process is an immutable, SSO-protected Preview with isolated Auth and Neon.
  // Never enable the entry on any other project or branch.
  e.NODE_ENV = "production";
  e.FARM_V2_ALLOWED_ORIGIN = runtime.origin;
  e.PLATFORM_BASE_URL = runtime.core;
  e.FARM_V2_ENTRY_ENABLED = "1";
  application = (await import("../artifacts/api-server/dist/serverless.mjs")).default;
}
export default function ohBrowserPreview(req, res) {
  if (application && Date.now() < runtime.deadline) return application(req, res);
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_OH_PREVIEW_CLOSED"}));
}
