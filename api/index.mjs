import { resolveOhPreviewRuntime } from "../oh-runtime.mjs";

const e = process.env;
const runtime = resolveOhPreviewRuntime({
  ...e,
  FARM_V2_OH_UNTIL: "2026-12-17T05:45:18.354Z",
  FARM_V2_OH_CORE_ORIGIN: "https://farm-v2-test-core-20261216-proo7yu0h-williamlee-codexs-projects.vercel.app",
});
let application;
if (runtime) {
  // This process is an immutable, SSO-protected Preview with isolated Auth and Neon.
  // Never enable the entry on any other project or branch.
  e.NODE_ENV = "production";
  e.FARM_V2_ALLOWED_ORIGIN = runtime.origin;
  e.PLATFORM_BASE_URL = runtime.core;
  e.FARM_V2_ENTRY_ENABLED = "1";
  e.FARM_V2_TEST_ACTOR_ID = "27c600af-0d47-402f-bcb8-ad34679a2acc";
  const native = (await import("../artifacts/api-server/dist/serverless.mjs")).default;
  const { createOhTicketRuntime } = await import("../artifacts/api-server/qa/oh-ticket-runtime.mjs");
  application = createOhTicketRuntime(runtime,native);
}
export default function ohBrowserPreview(req, res) {
  if (application && Date.now() < runtime.deadline) {
    const path=String(req.url??"").split("?")[0], read=req.method==="GET"||req.method==="HEAD";
    const allowed=(req.method==="GET"&&path==="/api/farm/v2/terrace/fixed-grid") || (read&&["/api/healthz/ready","/api/farm/v2/state"].includes(path)) || (["GET","POST"].includes(req.method)&&["/api/oh/access","/api/farm/v2/session"].includes(path));
    if(allowed)return application(req,res);
    res.statusCode=404;res.setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");
    return res.end(JSON.stringify({error:"FIXED664_PREVIEW_READ_NOT_MOUNTED"}));
  }
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_OH_PREVIEW_CLOSED"}));
}
