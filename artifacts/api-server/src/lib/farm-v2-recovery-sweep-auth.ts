import { timingSafeEqual } from "node:crypto";

/**
 * Recovery sweep authentication. Vercel Cron calls the endpoint as GET with
 * `Authorization: Bearer $CRON_SECRET`; the manual operator entry calls it with
 * `x-farm-recovery-key`. Both secrets are accepted, and an unconfigured
 * endpoint authorizes nothing.
 */
export const FARM_RECOVERY_SWEEP_SECRET_KEYS = [
  "CRON_SECRET",
  "FARM_V2_RECOVERY_CRON_SECRET",
] as const;

export function readFarmRecoverySweepSecrets(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return FARM_RECOVERY_SWEEP_SECRET_KEYS.map((key) => env[key] ?? "").filter(
    (secret) => secret.length > 0,
  );
}

/** Constant time, and false whenever nothing is configured. */
export function farmRecoverySweepAuthorized(
  offered: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!offered) return false;
  const provided = Buffer.from(offered);
  return readFarmRecoverySweepSecrets(env).some((secret) => {
    const expected = Buffer.from(secret);
    return (
      provided.length === expected.length && timingSafeEqual(provided, expected)
    );
  });
}

/** `Authorization: Bearer <token>` or a bare token, as before. */
export function farmRecoverySweepOffered(header: {
  key?: string;
  authorization?: string;
}): string {
  if (header.key) return header.key;
  return (header.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
}
