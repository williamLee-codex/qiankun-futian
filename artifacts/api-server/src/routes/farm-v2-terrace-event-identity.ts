// Server-issued occurrence IDs must bind to the exact approved tier and event art.
import { eventArtName } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";

const nativeCode = /^(initial|resonance|manifest|descent)-0[1-6]$/;
const occurrence = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function verifiedTerraceEventIdentity(value: Record<string, unknown>) {
  const codes = [value.sprite_code, value.code, value.event_code].filter(code => code !== undefined);
  if (!codes.length) return value.event_id === undefined; // old text-only result, never a coded event
  const code = codes[0];
  if (typeof code !== "string" || !nativeCode.test(code) || codes.some(x => x !== code) ||
      typeof value.event_id !== "string" || !occurrence.test(value.event_id) ||
      typeof value.tier !== "number") return false;
  const expected = eventArtName(value.tier, "", code);
  return expected !== null && value.label === expected;
}
