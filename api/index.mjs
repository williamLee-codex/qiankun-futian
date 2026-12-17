import { resolveOhPreviewRuntime } from "../oh-runtime.mjs";

const e = process.env;
const runtime = resolveOhPreviewRuntime({
  ...e,
  FARM_V2_OH_UNTIL: "2026-12-17T05:16:42.470Z",
  FARM_V2_OH_CORE_ORIGIN: "https://farm-v2-test-core-20261216-6b7cmztyt-williamlee-codexs-projects.vercel.app",
});
let application;
if (runtime) {
  // This process is an immutable, SSO-protected Preview with isolated Auth and Neon.
  // Never enable the entry on any other project or branch.
  e.NODE_ENV = "production";
  e.FARM_V2_ALLOWED_ORIGIN = runtime.origin;
  e.PLATFORM_BASE_URL = runtime.core;
  e.FARM_V2_ENTRY_ENABLED = "1";
  const native = (await import("../artifacts/api-server/dist/serverless.mjs")).default;
  const { createOhTicketRuntime } = await import("../artifacts/api-server/qa/oh-ticket-runtime.mjs");
  application = createOhTicketRuntime(runtime,native);
}
export default function ohBrowserPreview(req, res) {
  if (application && Date.now() < runtime.deadline) return application(req, res);
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_OH_PREVIEW_CLOSED"}));
}
