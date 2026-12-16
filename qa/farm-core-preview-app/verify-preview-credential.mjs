// Read-only check for the isolated Farm Core preview, not a runtime endpoint.
const ref = "xiaowei/farm-v2-core-credential-proof-20261216";
const origin = "https://jfedyxmfnhghwvszsycg.supabase.co";
const e = process.env;
function finish(result, details = "") {
  console.log("FARM_CORE_AUTH_CHECK " + result + (details ? " " + details : ""));
  if (result !== "PASS") process.exitCode = 1;
}
async function run() {
  if (e.VERCEL_ENV !== "preview" || e.VERCEL_GIT_COMMIT_REF !== ref ||
      e.FARM_V2_ENTRY_ENABLED !== "0" || (e.SUPABASE_URL !== origin && e.SUPABASE_URL !== origin + "/")) {
    return finish("GUARD_CLOSED");
  }
  const key = e.SUPABASE_SERVICE_ROLE_KEY;
  const pub = e.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY;
  if (!key || !pub || key === pub) return finish("CREDENTIAL_UNCONFIGURED");
  const url = origin + "/rest/v1/apps?select=status&status=eq.available&limit=2";
  const request = (apikey, extra = {}) => fetch(url, {
    headers: { apikey, ...extra }, redirect: "error", signal: AbortSignal.timeout(6000)
  });
  const svc = await request(key, key.startsWith("sb_secret_") ? {} : { Authorization: "Bearer " + key });
  const app = svc.ok ? await svc.json() : null;
  const anon = await request(pub);
  const protectedCatalog = anon.status === 401 || anon.status === 403;
  const match = Array.isArray(app) && app.length === 1 && app[0]?.status === "available";
  finish(svc.ok && match && protectedCatalog ? "PASS" : "FAIL",
    "service_http=" + svc.status + " public_http=" + anon.status);
}
run().catch(() => finish("REQUEST_FAILED"));
