import type { CSSProperties } from "react";

export type FarmCropStage = 0 | 25 | 50 | 75 | 100;

export function getFarmCropStage(progress: number, ready: boolean): FarmCropStage {
  return ready ? 100 : progress >= .75 ? 75 : progress >= .5 ? 50 : progress >= .25 ? 25 : 0;
}

export function getFarmCropRows(count: number): number[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 20) return [];
  const rowCount = Math.max(1, Math.ceil(count / Math.ceil(Math.sqrt(count * 1.45))));
  const even = Math.floor(count / rowCount);
  const extra = count % rowCount;
  return Array.from({ length: rowCount }, (_, i) => even + (i < extra ? 1 : 0));
}

const cropPalette = [
  ["#a5c951","#f3d763","#6dba43"],
  ["#6bcaff","#c7f4fd","#37a7c7"],
  ["#d186ed","#ffe1fa","#9661da"],
  ["#e8bb48","#fff0b9","#9bc641"],
  ["#e78b90","#ffc5a1","#ab595f"],
  ["#9c78d2","#ecd5ff","#b78add"],
];

export function FarmFieldCropArt({ landId, stage, quantity }: { landId: number; stage: FarmCropStage; quantity: number }) {
  const rows = getFarmCropRows(quantity);
  if (!rows.length) return null;
  const [shade,glow,leaf] = cropPalette[landId - 1] ?? cropPalette[0];
  const columns = Math.max(...rows);
  const art = (import.meta.env.BASE_URL ?? "/") + "images/plants/" + landId + "-0.webp";
  const style = { "--farm-crop-shade":shade, "--farm-crop-glow":glow, "--farm-crop-leaf":leaf, "--farm-crop-columns":columns, "--farm-crop-rows":rows.length } as CSSProperties;
  return <span className="farm-v2-crop-stage farm-v2-crop-bed" data-stage={stage} data-quantity={quantity}
    role="img" aria-label={quantity + " 株 · " + (stage === 0 ? "種子" : stage === 100 ? "成熟" : "生長 " + stage + "%")} style={style}>
    {rows.map((cells,row)=><span key={row} className="farm-v2-crop-row" aria-hidden="true">
      {Array.from({length:cells},(_,item)=><span key={item} className="farm-v2-crop-unit">
        {stage >= 50 && <img src={art} alt="" draggable={false} decoding="async" />}
        {stage < 50 && <span className={stage === 0 ? "farm-v2-crop-seed" : "farm-v2-crop-sprout"} />}
      </span>)}
    </span>)}
  </span>;
}