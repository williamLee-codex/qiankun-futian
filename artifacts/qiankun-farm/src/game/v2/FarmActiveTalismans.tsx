import type { FarmActiveTalismanEffects } from "./treasureBagInventory";
import "./farmActiveTalismans.css";

import { FARM_V2_LANDS } from "./canonicalLandData";
const lands = FARM_V2_LANDS.map(land => land.landName);

export function FarmActiveTalismans({ effects, clock, art }: {
  effects?: FarmActiveTalismanEffects;
  clock: number;
  art: { protection: string; double: string };
}) {
  const until = effects?.protectionExpiresAt ? Date.parse(effects.protectionExpiresAt) : 0;
  const remaining = Number.isFinite(until) ? Math.max(0, Math.ceil((until - clock) / 1000)) : 0;
  const fieldIds = [...new Set(effects?.doubleLandIds ?? [])]
    .filter(id => Number.isInteger(id) && id >= 1 && id <= lands.length).sort((a, b) => a - b);
  if (!remaining && !fieldIds.length) return null;
  const mm = String(Math.floor((remaining % 3600) / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");
  const hh = Math.floor(remaining / 3600);
  const duration = (hh ? String(hh).padStart(2, "0") + ":" : "") + mm + ":" + ss;

  return <aside className="farm-active-talismans" aria-label="生效中的符咒">
    {remaining > 0 && <div className="farm-active-talisman" data-charm="protection">
      <img src={art.protection} style={{ WebkitMaskImage: `url("${art.protection.replace(/\.png$/, "-mask.svg")}")`, maskImage: `url("${art.protection.replace(/\.png$/, "-mask.svg")}")` }} alt="農田1小時保護符" width={64} height={64} draggable={false} />
      <time aria-label="保護符剩餘時間">{duration}</time>
    </div>}
    {fieldIds.length > 0 && <div className="farm-active-talisman" data-charm="double-harvest">
      <img src={art.double} style={{ WebkitMaskImage: `url("${art.double.replace(/\.png$/, "-mask.svg")}")`, maskImage: `url("${art.double.replace(/\.png$/, "-mask.svg")}")` }} alt="收成雙倍符" width={64} height={64} draggable={false} />
      <span>作用田</span>
      <ul aria-label="雙倍符作用田">{fieldIds.map(id => <li key={id}>{lands[id - 1]}</li>)}</ul>
    </div>}
  </aside>;
}
