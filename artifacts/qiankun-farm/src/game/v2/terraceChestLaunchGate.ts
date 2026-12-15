import type { FarmTerraceChestTransport } from "./farmTerraceChestTransport";

// Only an explicit build flag enables the production entry wiring. The server
// applies its independent default-off feature gate and verified account auth.
export function terraceChestLaunchGate(flag: unknown, transport?: FarmTerraceChestTransport) {
  return flag === "1" && transport ? { transport, artwork: true } : undefined;
}
