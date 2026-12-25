import { describe, expect, it } from "vitest";
import {
  farmRecoverySweepAuthorized,
  farmRecoverySweepOffered,
  readFarmRecoverySweepSecrets,
} from "./farm-v2-recovery-sweep-auth";

const VERCEL = { CRON_SECRET: "vercel-cron-secret" };
const MANUAL = { FARM_V2_RECOVERY_CRON_SECRET: "operator-secret" };

describe("recovery sweep authorization", () => {
  it("accepts the Vercel Cron secret", () => {
    expect(farmRecoverySweepAuthorized("vercel-cron-secret", VERCEL)).toBe(true);
  });

  it("accepts the manual operator secret", () => {
    expect(farmRecoverySweepAuthorized("operator-secret", MANUAL)).toBe(true);
  });

  it("accepts either secret when both are configured", () => {
    const env = { ...VERCEL, ...MANUAL };
    expect(farmRecoverySweepAuthorized("vercel-cron-secret", env)).toBe(true);
    expect(farmRecoverySweepAuthorized("operator-secret", env)).toBe(true);
  });

  it("does not let one secret authorize the other", () => {
    const env = { ...VERCEL, ...MANUAL };
    expect(farmRecoverySweepAuthorized("operator-secret", VERCEL)).toBe(false);
    expect(farmRecoverySweepAuthorized("vercel-cron-secret", MANUAL)).toBe(false);
  });

  it("fails closed when nothing is configured", () => {
    expect(readFarmRecoverySweepSecrets({})).toEqual([]);
    expect(farmRecoverySweepAuthorized("", {})).toBe(false);
    expect(farmRecoverySweepAuthorized("anything", {})).toBe(false);
    expect(
      farmRecoverySweepAuthorized("", { CRON_SECRET: "", FARM_V2_RECOVERY_CRON_SECRET: "" }),
    ).toBe(false);
  });

  it("rejects a wrong, empty or prefix secret", () => {
    const env = { ...VERCEL, ...MANUAL };
    expect(farmRecoverySweepAuthorized("", env)).toBe(false);
    expect(farmRecoverySweepAuthorized("nope", env)).toBe(false);
    expect(farmRecoverySweepAuthorized("vercel-cron-secre", env)).toBe(false);
    expect(farmRecoverySweepAuthorized("vercel-cron-secrets", env)).toBe(false);
  });
});

describe("recovery sweep credential extraction", () => {
  it("prefers the manual recovery key header", () => {
    expect(
      farmRecoverySweepOffered({
        key: "operator-secret",
        authorization: "Bearer vercel-cron-secret",
      }),
    ).toBe("operator-secret");
  });

  it("reads a bearer token the way Vercel Cron sends it", () => {
    expect(farmRecoverySweepOffered({ authorization: "Bearer vercel-cron-secret" })).toBe(
      "vercel-cron-secret",
    );
  });

  it("still accepts a bare token and an absent header", () => {
    expect(farmRecoverySweepOffered({ authorization: "vercel-cron-secret" })).toBe(
      "vercel-cron-secret",
    );
    expect(farmRecoverySweepOffered({})).toBe("");
    expect(farmRecoverySweepOffered({ authorization: "" })).toBe("");
  });
});
