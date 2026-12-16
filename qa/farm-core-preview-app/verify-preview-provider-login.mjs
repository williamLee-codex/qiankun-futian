// One synthetic account; no mail, no credentials or user IDs in logs.
import { randomBytes, randomUUID } from "node:crypto";
const origin = "https://jfedyxmfnhghwvszsycg.supabase.co";
const ref = "xiaowei/farm-v2-core-credential-proof-20261216";
const e = process.env;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let actor, access, stage = "guard", errorStage, cleanup = "not_needed";
const admin = e.SUPABASE_SERVICE_ROLE_KEY;
const publishable = e.FARM_V2_TEST_SUPABASE_PUBLISHABLE_KEY;
async function req(path, { method = "GET", adminCall = false, bearer, data } = {}) {
  const key = adminCall ? admin : publishable;
  const headers = { apikey: key, accept: "application/json" };
  if (adminCall && !key.startsWith("sb_secret_")) headers.authorization = "Bearer " + key;
  if (bearer) headers.authorization = "Bearer " + bearer;
  if (data) headers["content-type"] = "application/json";
  return fetch(origin + "/auth/v1/" + path, {
    method, headers, body: data ? JSON.stringify(data) : undefined,
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6500)
  });
}
const check = ok => { if (!ok) throw Error("assert"); };
try {
  check(e.VERCEL_ENV === "preview" && e.VERCEL_GIT_COMMIT_REF === ref && e.FARM_V2_ENTRY_ENABLED === "0" &&
    [origin, origin + "/"].includes(e.SUPABASE_URL) && admin && admin !== publishable &&
    /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable ?? ""));
  stage = "provider_settings";
  const settings = await req("settings");
  check(settings.ok);
  const policy = await settings.json();
  check(policy.disable_signup === true && policy.external?.email === true && policy.external?.anonymous_users !== true);
  const email = "farm-preview-" + randomUUID() + "@example.test";
  const password = randomBytes(32).toString("base64url") + "Aa7!";
  stage = "create";
  const created = await req("admin/users", {
    method: "POST", adminCall: true, data: { email, password, email_confirm: true }
  });
  check(created.ok);
  const user = await created.json();
  check(uuid.test(user.id ?? "") && user.email === email);
  actor = user.id;
  check(typeof user.email_confirmed_at === "string");
  stage = "wrong_password";
  const wrong = await req("token?grant_type=password", {
    method: "POST", data: { email, password: password + "bad" }
  });
  check(wrong.status === 400 || wrong.status === 401);
  stage = "login";
  const login = await req("token?grant_type=password", { method: "POST", data: { email, password } });
  check(login.ok);
  const session = await login.json();
  access = session.access_token;
  check(typeof access === "string" && typeof session.refresh_token === "string" && session.user?.id === actor);
  stage = "verified_user";
  const identity = await req("user", { bearer: access });
  check(identity.ok);
  const verified = await identity.json();
  check(verified.id === actor && verified.aud === "authenticated" && verified.is_anonymous === false &&
    typeof verified.email_confirmed_at === "string");
  stage = "logout";
  const logout = await req("logout?scope=global", { method: "POST", bearer: access });
  check(logout.ok);
  stage = "refresh_after_logout";
  const refresh = await req("token?grant_type=refresh_token", {
    method: "POST", data: { refresh_token: session.refresh_token }
  });
  check(refresh.status === 400 || refresh.status === 401);
} catch { errorStage = stage; }
finally {
  if (actor) {
    try {
      const removed = await req("admin/users/" + actor, { adminCall: true, method: "DELETE" });
      check(removed.ok);
      const gone = await req("admin/users/" + actor, { adminCall: true });
      check(gone.status === 404);
      cleanup = "verified";
    } catch { cleanup = "failed"; }
  }
}
const ok = !errorStage && cleanup === "verified";
console.log("FARM_CORE_PROVIDER_LOGIN " + (ok ? "PASS" : "FAIL") + " stage=" + (errorStage ?? "complete") + " cleanup=" + cleanup);
if (!ok) process.exitCode = 1;
