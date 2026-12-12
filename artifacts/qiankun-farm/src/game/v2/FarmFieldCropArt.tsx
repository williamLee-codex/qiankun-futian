import { useState, type CSSProperties } from "react";
import type { SoilQuad, ScenePoint } from "./sceneInteractionRuntime";
import { FARM_FIELD_GROWTH_ASSETS } from "./farmFieldGrowthAssets";

export type FarmCropStage = 0 | 25 | 50 | 75 | 100;

export function getFarmCropStage(progress: number, ready: boolean): FarmCropStage {
  return ready ? 100 : progress >= .75 ? 75 : progress >= .5 ? 50 : progress >= .25 ? 25 : 0;
}

export function getFarmCropRows(count: number, landId = 0): number[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 20) return [];
  if (landId === 5 && count === 3) return [2, 1];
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
  ["#e6f9bb","#fffbea","#bce392"],
  ["#d186ed","#ffe1fa","#9661da"],
  ["#e8bb48","#fff0b9","#9bc641"],
  ["#e78b90","#ffc5a1","#ab595f"],
  ["#9c78d2","#ecd5ff","#b78add"],
];

// Small field sprites, not the warehouse bag art. Broad color facets survive at phone size.
const seedArt = [
  { outline:"M3 18Q4 9 12 7L21 4 18 11Q15 19 7 21Z",shell:"#d49128",light:"#ffe491",rim:"#67360f",facet:"M5 17Q9 10 18 7L13 14 6 19Z",mark:"M8 17L15 11" },
  { outline:"M16 3Q9 9 13 14Q16 17 22 15Q19 21 12 21Q5 21 4 15Q3 8 16 3Z",shell:"#6599a7",light:"#f6f2ce",rim:"#14252a",facet:"M13 6Q5 12 7 16Q9 19 14 19L10 15Q8 11 13 6Z",mark:"M6 14Q6 18 10 19" },
  { outline:"M3 11Q5 5 11 6L15 6Q21 7 21 13Q20 20 13 21Q7 22 4 18Q2 16 3 11Z",shell:"#be4a46",light:"#ffb295",rim:"#651b28",facet:"M5 11Q8 7 15 8L18 10Q12 9 7 15Z",mark:"M9 8Q8 11 9 13" },
  { outline:"M12 2 18 8 19 15 15 20 9 22 5 16 6 9Z",shell:"#9558c9",light:"#efbbff",rim:"#49296a",facet:"M12 4 15 9 12 16 8 18 8 10Z",mark:"M12 6L10 11 9 16" },
  { outline:"M4 18Q1 7 22 5Q22 12 17 17Q12 22 4 18Z",shell:"#52a065",light:"#c7f29b",rim:"#235638",facet:"M5 17Q10 9 19 7Q15 12 11 14L7 18Z",mark:"M6 17Q12 11 17 9" },
  { outline:"M14 2 18 7 17 13 12 21 6 22 7 16 9 8Z",shell:"#33274b",light:"#b69ddb",rim:"#ebca7b",facet:"M14 4 16 8 11 17 8 20 10 12Z",mark:"M13 8L10 15" },
] as const;

function FarmSeedSprite({ landId, style }: { landId: number; style: CSSProperties }) {
  const { outline, shell, light, rim, facet, mark } = seedArt[landId - 1] ?? seedArt[0];
  return <svg className="farm-v2-crop-seed" data-seed-kind={landId} viewBox="0 0 24 24"
    style={style} focusable="false" aria-hidden="true">
    <path d={outline} fill={shell} stroke={rim} strokeWidth="1.45" strokeLinejoin="round" />
    <path d={facet} fill={light} />
    <path d={mark} fill="none" stroke={light} strokeWidth="1.2" strokeLinecap="round" />
  </svg>;
}

const stageIndex = {0:0,25:1,50:2,75:3,100:4} as const;
const stageHeightScale = {25:.10,50:.30,75:.60,100:1} as const;
const matureVisibleHeight = 67.5;

/** The approved sizes are about the visible alpha bounds, never the full image. */
export function getFarmCropVisibleHeight(stage: FarmCropStage, landId = 1) {
  if (stage === 0) return landId === 6 ? 4.6 : 5.4;
  return matureVisibleHeight * stageHeightScale[stage];
}

function artAt(landId: number, stage: FarmCropStage) {
  return (FARM_FIELD_GROWTH_ASSETS[landId-1] ?? FARM_FIELD_GROWTH_ASSETS[0])[stageIndex[stage]];
}

export function getFarmCropImageStyle(landId: number, visibleHeight: number, sceneWidth: number, stage: FarmCropStage = 100) {
  const [,width,height,x1,y1,x2,y2] = artAt(landId,stage);
  const scale = visibleHeight/(y2-y1);
  return {
    style: {
      width: width*scale/sceneWidth*100+"cqw",
      height: height*scale/sceneWidth*100+"cqw",
      translate: -(x1+x2)/(2*width)*100+"% "+(height-y2)/height*100+"%",
    } as CSSProperties,
  };
}

export function getFarmCropPositions(rows: number[], soil: SoilQuad, center: ScenePoint, box: ScenePoint, landId = 0, foreground = 0) {
  const columns = Math.max(...rows);
  const [backLeft, backRight, frontRight, frontLeft] = soil;
  const middleDepth = (frontLeft[1] + frontRight[1] - backLeft[1] - backRight[1]) / 2;
  const singleAnchor: ScenePoint = [center[0], center[1] + middleDepth * foreground];
  const at = (a: ScenePoint, b: ScenePoint, v: number): ScenePoint =>
    [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v];
  return rows.map((cells, row) => {
    // All rows share a pitch on the soil plane. Incomplete rows stay centred.
    const spread = landId === 1;
    const canopyRows = (landId === 3 || landId === 5) && rows.length === 2;
    const v = foreground + (rows.length === 1 ? .5 : (spread ? .17 : canopyRows ? .34 : .26) + (spread ? .62 : canopyRows ? .46 : .48) * row / (rows.length - 1));
    const left = at(backLeft, frontLeft, v);
    const right = at(backRight, frontRight, v);
    return Array.from({ length: cells }, (_, item) => {
      const point = columns === 1 ? singleAnchor : at(left, right, .5 + (item - (cells - 1) / 2) * .89 / columns);
      return {
        x: 50 + (point[0] - center[0]) / box[0] * 100,
        y: 50 + (point[1] - center[1]) / box[1] * 100,
        w: Math.min(.88, (right[0] - left[0]) / box[0] * .75 / columns) * 100,
        h: (columns === 1 ? .62 : .63 / rows.length * (.88 + .22 * v)) * 100,
      };
    });
  });
}

function FarmVisibleSprout({ style, compact, contrasting }: { style: CSSProperties; compact: boolean; contrasting: boolean }) {
  const outline = contrasting ? { stroke: "#14252a", strokeWidth: 1.65, strokeLinejoin: "round" as const, paintOrder: "stroke" } : {};
  return <svg className="farm-v2-crop-fallback" viewBox="0 0 24 32" style={style}
    data-sprout-contrast={contrasting ? "light-on-blue" : undefined}
    aria-hidden="true" focusable="false">
    <path d="M10 32C12 23 12 16 11 8L14 8C15 18 15 25 14 32Z" fill="var(--farm-crop-leaf)" {...outline} />
    {!compact && <path d="M12 24C6 24 3 21 1 16C7 16 11 18 12 22C16 17 20 16 23 16C21 22 18 24 13 25Z"
      fill="var(--farm-crop-leaf)" {...outline} />}
    <path d="M13 15C5 15 2 10 1 5C8 5 12 9 13 13C14 5 18 2 23 0C23 8 19 14 13 15Z"
      fill="var(--farm-crop-shade)" {...outline} />
    <path d="M13 14C15 9 18 6 21 4C19 9 16 13 13 14ZM11 13C9 12 5 10 4 7C8 8 10 10 11 13Z"
      fill="var(--farm-crop-glow)" />
  </svg>;
}

export function FarmFieldCropArt({ landId, stage, quantity, soil, center, box, sceneSize }: {
  landId: number; stage: FarmCropStage; quantity: number; soil: SoilQuad; center: ScenePoint; box: ScenePoint; sceneSize: ScenePoint;
}) {
  const [loadedArt, setLoadedArt] = useState<string>();
  const rows = getFarmCropRows(quantity, landId);
  if (!rows.length) return null;
  const [shade,glow,leaf] = cropPalette[landId - 1] ?? cropPalette[0];
  const positions = getFarmCropPositions(rows, soil, center, box, landId, .10);
  const [sceneWidth] = sceneSize;
  const visibleHeight = getFarmCropVisibleHeight(stage,landId);
  const [asset] = artAt(landId,stage);
  const art = (import.meta.env.BASE_URL ?? "/")+"images/plants/"+asset;
  const artLoaded = loadedArt === art;
  const style = { "--farm-crop-shade":shade, "--farm-crop-glow":glow, "--farm-crop-leaf":leaf } as CSSProperties;
  return <span className="farm-v2-crop-stage farm-v2-crop-bed" data-stage={stage} data-quantity={quantity}
    data-crop-art={artLoaded ? "loaded" : "fallback"}
    role="img" aria-label={quantity + " 株 · " + (stage === 0 ? "種子" : stage === 100 ? "成熟" : "生長 " + stage + "%")} style={style}>
    {positions.map((cells,row)=><span key={row} className="farm-v2-crop-row" aria-hidden="true">
      {cells.map(({ x, y, w, h }, item) => {
        // The fallback has no vertical transparent margins. Preserve the distinct seeds.
        const sprite = (stage === 0 ? visibleHeight * 24 / 20 : visibleHeight) / sceneWidth * 100;
        const smallPlantStyle = { width: (stage === 0 ? sprite : sprite * .75) + "cqw", height: sprite + "cqw" };
        return <span key={item} className="farm-v2-crop-unit" data-crop-visible-height={visibleHeight}
          style={{ left: x + "%", top: y + "%", width: w + "%", height: h + "%" }}>
          <img key={art} src={art} alt="" draggable={false} decoding="async"
            onLoad={(event) => { if (event.currentTarget.naturalWidth > 0) setLoadedArt(art); }}
            onError={() => setLoadedArt(previous => previous === art ? undefined : previous)}
            style={getFarmCropImageStyle(landId, visibleHeight, sceneWidth, stage).style} />
          {stage === 0
            ? <FarmSeedSprite landId={landId} style={smallPlantStyle} />
            : <FarmVisibleSprout style={smallPlantStyle} compact={stage === 25} contrasting={landId === 2} />}
        </span>;
      })}
    </span>)}
  </span>;
}