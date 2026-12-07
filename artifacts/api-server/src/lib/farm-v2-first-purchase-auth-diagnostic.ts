import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { logger } from "./logger";

type LocalFailure = "MISSING_LAUNCH_TOKEN" | "INVALID_LAUNCH_IDENTITY";

export function firstPurchaseAuthFailure(
  res: Response,
  failure: { local: LocalFailure } | { platform: unknown },
) {
  const upstream = "platform" in failure ? failure.platform : null;
  const code = upstream && typeof upstream === "object" && "error" in upstream
    ? upstream.error
    : undefined;

  // Never log upstream strings verbatim, even when formatted as error codes.
  const [errorCode, verificationLayer] = "local" in failure
    ? [failure.local, failure.local === "MISSING_LAUNCH_TOKEN" ? "farm_credential" : "farm_identity"]
    : code === "INVALID_REPLIT_SECRET"
      ? [code, "platform_bridge"]
      : code === "INVALID_LAUNCH_TOKEN" || code === "LAUNCH_TOKEN_NOT_ACTIVE"
        ? [code, "platform_session"]
        : ["FIRST_PURCHASE_PLATFORM_UNCLASSIFIED_401", "platform_unclassified"];

  // A caller-supplied ID can contain credentials or personal information.
  const requestId = randomUUID();
  res.setHeader("X-Farm-Diagnostic-Id", requestId);
  console.warn(JSON.stringify({ event: "farm_v2_first_purchase_401", requestId, errorCode, verificationLayer }));
}
