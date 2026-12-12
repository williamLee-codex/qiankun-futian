export type FarmOrdinaryChaosDelivery = "legacy" | "inbox" | "paused" | "unavailable";

export type FarmOrdinaryChaosFeature = {
  ordinaryChaosInbox?: boolean;
  ordinaryChaosDelivery?: FarmOrdinaryChaosDelivery;
};

export function resolveFarmOrdinaryChaosDelivery(
  features: FarmOrdinaryChaosFeature | undefined,
  directRead: boolean,
  previous?: FarmOrdinaryChaosDelivery,
): FarmOrdinaryChaosDelivery {
  const supplied = features?.ordinaryChaosDelivery;
  if (supplied === "legacy") return features?.ordinaryChaosInbox === true ? "unavailable" : supplied;
  if (supplied === "inbox" || supplied === "paused" || supplied === "unavailable") return supplied;
  if (supplied !== undefined) return "unavailable";
  if (features?.ordinaryChaosInbox === true) return previous === "paused" || previous === "unavailable" ? previous : "inbox";
  if (!directRead && previous) return previous;
  // A missing hint from an older server is normal on the initial visit, but
  // does not authorize direct credit after an inbox-capable state was seen.
  return previous && previous !== "legacy" ? "unavailable" : "legacy";
}
