/** Exact sprite code parity with the 8b91079e Terrace event catalogue.
 * The server only verifies the code/tier pair; presentation labels stay client-owned.
 */
const EVENT_FOLDERS = ["initial", "resonance", "manifest", "descent"] as const;
const EVENT_INDEX = ["01", "02", "03", "04", "05", "06"] as const;

export function isTerraceEventArtCode(tier: number, code: string): boolean {
  if (!Number.isInteger(tier) || tier < 1 || tier > EVENT_FOLDERS.length) return false;
  const folder = EVENT_FOLDERS[tier - 1];
  return EVENT_INDEX.some(index => code === `${folder}-${index}`);
}
