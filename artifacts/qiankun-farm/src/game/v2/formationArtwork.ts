import { PREMIUM_FORMATION_ID } from "./formationCatalog";

const APPROVED_FORMATION_ART: Readonly<Record<string, string>> = Object.freeze({
  FORMATION_JIUXIAO_288: "jiuxiao-eight-gates-approved.png",
  [PREMIUM_FORMATION_ID]: "taixu-red-galaxy-approved.png",
  FORMATION_XUANLING_188: "xuanling-purple-orb-approved.png",
});

/** Approved formation artwork, shipped with the farm build. */
export function formationArtwork(id: string | null | undefined): string | null {
  // Also compiled by the api-server project, which has no Vite ImportMeta types.
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  if (!id || !Object.prototype.hasOwnProperty.call(APPROVED_FORMATION_ART, id)) return null;
  return `${base}images/farm/formations/${APPROVED_FORMATION_ART[id]}`;
}
