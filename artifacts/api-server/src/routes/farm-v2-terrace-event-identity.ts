// Exact approved event identity display names from a1c9a92 TERRACE_EVENT_ART; no reward or odds logic here.
import { isTerraceEventArtCode } from "./farm-v2-terrace-event-art-code";
const names: Readonly<Record<string,string>> = {
  "initial-01": "靈泉洗心",
  "initial-02": "清風拂塵",
  "initial-03": "草木感恩",
  "initial-04": "水脈初通",
  "initial-05": "天降甘霖",
  "initial-06": "靈氣入體",
  "resonance-01": "地脈共鳴",
  "resonance-02": "仙泉賜福",
  "resonance-03": "天地同心",
  "resonance-04": "菩提結緣",
  "resonance-05": "福澤靈田",
  "resonance-06": "靈光照身",
  "manifest-01": "天雷破障",
  "manifest-02": "紫氣東來",
  "manifest-03": "菩提賜福",
  "manifest-04": "地湧金蓮",
  "manifest-05": "造化初現",
  "manifest-06": "天道垂青",
  "descent-01": "九霄雷動",
  "descent-02": "天恩普降",
  "descent-03": "造化賜福",
  "descent-04": "萬物豐盈",
  "descent-05": "天人合一",
  "descent-06": "天道賜恩"
};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function verifiedTerraceEventIdentity(value: Record<string,unknown>) {
  const codes=[value.sprite_code,value.code,value.event_code].filter(v=>v!==undefined);
  const code=codes[0];
  return typeof code==="string" && value.sprite_code===code && codes.every(v=>v===code) &&
    typeof value.tier==="number" && isTerraceEventArtCode(value.tier,code) &&
    typeof value.event_id==="string" && uuid.test(value.event_id) &&
    typeof value.at==="number" && Number.isSafeInteger(value.at) && value.at>0 && value.label===names[code];
}
