import type { TalismanCode } from "./terrace664Spec";
import type { TerraceTransport } from "./terrace664Transport";

/**
 * Client binding for the 664 grid. The paths mirror the approved prototype
 * function names (`perform_tap`, `tian_mark_activate_at`, `tian_damage_use_at`,
 * 共工 and the three boards); they are only reachable while the deployment sets
 * FARM_V2_TERRACE_GRID_664_ENABLED, so no live request happens before the
 * server side is released.
 */
export const TERRACE_664_BASE = "farm/v2/terrace/grid";

export function terrace664Transport(
  request: (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>,
  newRequestId: () => string,
): TerraceTransport {
  return {
    read: () => request(TERRACE_664_BASE, "GET"),
    strike: ({ requestId, slot, auto }) => request(`${TERRACE_664_BASE}/tap`, "POST", {
      requestId: requestId || newRequestId(),
      slot,
      auto,
    }),
    activate: ({ requestId, id }) => request(`${TERRACE_664_BASE}/talisman`, "POST", {
      requestId: requestId || newRequestId(),
      id,
    }),
    useDamage: ({ requestId, id, slot }) => request(`${TERRACE_664_BASE}/talisman/damage`, "POST", {
      requestId: requestId || newRequestId(),
      id,
      slot,
    }),
    gonggong: ({ requestId }) => request(`${TERRACE_664_BASE}/gonggong`, "POST", {
      requestId: requestId || newRequestId(),
    }),
    boards: () => request(`${TERRACE_664_BASE}/boards`, "GET"),
    quests: () => request(`${TERRACE_664_BASE}/quests`, "GET"),
  };
}

/** The only talismans with an approved effect may be spent from the map. */
export const TERRACE_664_SPENDABLE: readonly TalismanCode[] = ["T01", "T03", "T04", "T06", "T11", "T12"];
