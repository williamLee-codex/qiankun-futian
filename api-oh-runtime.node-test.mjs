import test from "node:test";
import assert from "node:assert/strict";
import { resolveOhPreviewRuntime } from "./oh-runtime.mjs";
const now = 1780000000000;
const env = {
  VERCEL_ENV: "preview",
  VERCEL_PROJECT_ID: "prj_yHLoOaazys2QKouxgRwWox4czYRy",
  VERCEL_GIT_COMMIT_REF: "xiaowei/farm-v2-oh-sso-preview-20261217",
  VERCEL_URL: "farm-v2-integration-release-c6f3778-abc123.vercel.app",
  FARM_V2_ENTRY_ENABLED: "0",
  FARM_V2_ATOMIC_POT_ENABLED: "0",
  FARM_DB_CONNECTION_MODE: "direct",
  FARM_V2_OH_UNTIL: new Date(now + 60_000).toISOString(),
  FARM_V2_BRIDGE_SHARED_SECRET: "0".repeat(64),
  FARM_V2_OH_CORE_ORIGIN: "https://farm-v2-test-core-20261216-core123-williamlee-codexs-projects.vercel.app",
  DATABASE_URL: "postgresql://farm_v2_runtime:dummy@ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"
};
test("existing V2 entry only resolves for an expiring isolated runtime", () => {
  assert.deepEqual(resolveOhPreviewRuntime(env,now), { origin: "https://" + env.VERCEL_URL, core: env.FARM_V2_OH_CORE_ORIGIN, deadline: now + 60_000 });
  assert.equal(env.FARM_V2_ENTRY_ENABLED,"0");
});
test("production, cross-project, wrong database, unsafe transport and expired windows stay closed", () => {
  for (const patch of [
    { VERCEL_ENV:"production" }, { VERCEL_PROJECT_ID:"wrong" }, { VERCEL_GIT_COMMIT_REF:"main" },
    { VERCEL_URL:"www.yuceluopan.com" }, { FARM_V2_OH_CORE_ORIGIN:"https://www.yuceluopan.com" },
    { FARM_V2_OH_UNTIL:new Date(now).toISOString() }, { FARM_V2_OH_UNTIL:new Date(now+31*60_000).toISOString() },
    { DATABASE_URL:env.DATABASE_URL.replace("/neondb?","/postgres?") }, { DATABASE_URL:env.DATABASE_URL.replace("require","disable") },
    { FARM_V2_BRIDGE_SHARED_SECRET:"" },{ FARM_V2_PLATFORM_AUTOMATION_SECRET:"present" },
    { FARM_V2_ATOMIC_POT_ENABLED:"1" }, { FARM_V2_ENTRY_ENABLED:"1" }
  ]) assert.equal(resolveOhPreviewRuntime({...env,...patch},now),null,JSON.stringify(patch));
});
