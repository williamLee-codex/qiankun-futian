import approved from "./farmV2PeakLimitedArt.data.json";

const byName=new Map(approved.map(({name,grade,file})=>[
  name,{grade,file},
]));

/** Presentation for an already-owned award, not a grant or catalogue. A season
 * or ordinary item never inherits art merely by sharing a name. */
export function farmV2PeakLimitedArt(award:{source:string;name:string}, assetBase="/") {
  const art=award.source==="peak"?byName.get(award.name):undefined;
  return art ? {grade:art.grade,path:`${assetBase}images/farm/peak-limited/${art.file}`} : undefined;
}
