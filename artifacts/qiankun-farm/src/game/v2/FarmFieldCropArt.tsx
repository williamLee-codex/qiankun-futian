import type { CSSProperties } from "react";
import type { SoilQuad, ScenePoint } from "./sceneInteractionRuntime";

export type FarmCropStage = 0 | 25 | 50 | 75 | 100;

export function getFarmCropStage(progress: number, ready: boolean): FarmCropStage {
  return ready ? 100 : progress >= .75 ? 75 : progress >= .5 ? 50 : progress >= .25 ? 25 : 0;
}

export function getFarmCropRows(count: number): number[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 20) return [];
  const target = Math.max(1, Math.ceil(count / Math.ceil(Math.sqrt(count * 1.45))));
  // Prefer a complete rectangle at common quantities (e.g. 10 = 5 × 2).
  const completeRows = [2, 3, 4].filter(n => count % n === 0 && count / n >= n && count / n <= 6);
  const rowCount = completeRows.sort((a,b) => Math.abs(a-target) - Math.abs(b-target))[0] ?? target;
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

export function getFarmCropPositions(rows: number[], soil: SoilQuad, center: ScenePoint, box: ScenePoint) {
  const columns = Math.max(...rows);
  const [backLeft, backRight, frontRight, frontLeft] = soil;
  const at = (a: ScenePoint, b: ScenePoint, v: number): ScenePoint =>
    [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v];
  return rows.map((cells, row) => {
    // All rows share a pitch on the soil plane. Incomplete rows stay centred.
    const v = rows.length === 1 ? .5 : .26 + .48 * row / (rows.length - 1);
    const left = at(backLeft, frontLeft, v);
    const right = at(backRight, frontRight, v);
    return Array.from({ length: cells }, (_, item) => {
      const point = columns === 1 ? center : at(left, right, .5 + (item - (cells - 1) / 2) * .89 / columns);
      return {
        x: 50 + (point[0] - center[0]) / box[0] * 100,
        y: 50 + (point[1] - center[1]) / box[1] * 100,
        w: Math.min(.88, (right[0] - left[0]) / box[0] * .75 / columns) * 100,
        h: (columns === 1 ? .62 : .63 / rows.length * (.88 + .22 * v)) * 100,
      };
    });
  });
}

export function FarmFieldCropArt({ landId, stage, quantity, soil, center, box }: {
  landId: number; stage: FarmCropStage; quantity: number; soil: SoilQuad; center: ScenePoint; box: ScenePoint;
}) {
  const rows = getFarmCropRows(quantity);
  if (!rows.length) return null;
  const [shade,glow,leaf] = cropPalette[landId - 1] ?? cropPalette[0];
  const positions = getFarmCropPositions(rows, soil, center, box);
  const art = (import.meta.env.BASE_URL ?? "/") + "images/plants/" + landId + "-0.webp";
  const style = { "--farm-crop-shade":shade, "--farm-crop-glow":glow, "--farm-crop-leaf":leaf } as CSSProperties;
  return <span className="farm-v2-crop-stage farm-v2-crop-bed" data-stage={stage} data-quantity={quantity}
    role="img" aria-label={quantity + " 株 · " + (stage === 0 ? "種子" : stage === 100 ? "成熟" : "生長 " + stage + "%")} style={style}>
    {positions.map((cells,row)=><span key={row} className="farm-v2-crop-row" aria-hidden="true">
      {cells.map(({ x, y, w, h },item)=><span key={item} className="farm-v2-crop-unit"
        style={{ left: x + "%", top: y + "%", width: w + "%", height: h + "%" }}>
        {stage >= 50 && <img src={art} alt="" draggable={false} decoding="async" />}
        {stage < 50 && <span className={stage === 0 ? "farm-v2-crop-seed" : "farm-v2-crop-sprout"} />}
      </span>)}
    </span>)}
  </span>;
}