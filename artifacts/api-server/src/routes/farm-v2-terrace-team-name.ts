/** Syntax only. The native transaction must approve this actor and exact name. */
export function isTerraceTeamNameTransportSafe(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    !/[\u0000-\u001f\u007f]/.test(value);
}
