export async function validateFarmIdentity(request, deps) {
  if (!deps.configured) return { status: 503, body: { error: "LAUNCH_VALIDATE_NOT_CONFIGURED" } };
  if (!deps.sharedSecretValid(request)) return { status: 401, body: { error: "INVALID_REPLIT_SECRET" } };
  if (!deps.entryEnabled()) return { status: 503, body: { error: "FARM_V2_ENTRY_DISABLED" } };
  const body = await request.json().catch(() => null);
  if (!body || typeof body.launchToken !== "string") return { status: 400, body: { error: "MISSING_LAUNCH_TOKEN" } };
  // Only opaque Farm sessions use this identity-only route. JWT launch/bootstrap
  // continues through the existing full validation and initialization flow.
  if (!/^fvs1\.[A-Za-z0-9_-]{43}$/.test(body.launchToken)) return { status: 401, body: { error: "INVALID_LAUNCH_TOKEN" } };
  const launchToken = body.launchToken;
  try {
    const [sessionResult, appResult] = await Promise.allSettled([
      measureIdentityStage("session", () => deps.validateSession(launchToken)),
      measureIdentityStage("catalog", () => deps.findAvailableApp("qiankun-futian")),
    ]);
    // Both results are required. Preserve session-error precedence even if
    // the catalog lookup fails first; neither result is cached across calls.
    if (sessionResult.status === "rejected") throw sessionResult.reason;
    const identity = sessionResult.value;
    if (!identity.userId?.trim() || identity.appId !== "qiankun-futian")
      return { status: 401, body: { error: "LAUNCH_TOKEN_NOT_ACTIVE" } };
    if (appResult.status === "rejected") throw appResult.reason;
    const app = appResult.value;
    if (!app || app.id !== "qiankun-futian") return { status: 404, body: { error: "APP_NOT_AVAILABLE" } };
    return { status: 200, body: { userId: identity.userId, appId: "qiankun-futian", ...(identity.expiresAt ? { expiresAt: identity.expiresAt } : {}) } };
  } catch (error) {
    if (error instanceof Error && error.message === "FARM_SESSION_NOT_ACTIVE")
      return { status: 401, body: { error: "LAUNCH_TOKEN_NOT_ACTIVE" } };
    return { status: 503, body: { error: "LAUNCH_VALIDATE_NOT_CONFIGURED" } };
  }
}

async function measureIdentityStage(stage, run) {
  const started = performance.now();
  let success = false;
  try {
    const value = await run();
    success = true;
    return value;
  } finally {
    try {
      console.info(JSON.stringify({ code: "FARM_IDENTITY_STAGE_TIMING", stage, durationMs: Math.round((performance.now() - started) * 10) / 10, success }));
    } catch { /* Logging cannot change authorization or expose credentials. */ }
  }
}
