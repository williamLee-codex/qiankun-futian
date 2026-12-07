import { FORMATION_DEFINITIONS } from "./formationCatalog";

/** Approved formation artwork, shipped with the farm build. */
export function formationArtwork(id: string | null | undefined): string | null {
  // Also compiled by the api-server project, which has no Vite ImportMeta types.
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  if (!id) return null;
  if (id === "FORMATION_XUANLING_188") return `${base}images/farm/formations/xuanling-juyuan.png`;
  if (id === "FORMATION_JIUXIAO_288") return `${base}images/farm/formations/jiuxiao-zaohua.png`;
  if (id === "FORMATION_PREMIUM_V2") return `${base}images/farm/formations/taixu-xinghe-formation.webp`;
  return FORMATION_DEFINITIONS.some((definition) => definition.id === id)
    ? `${base}images/farm/formations/taixu-xinghe-formation.webp`
    : null;
}
