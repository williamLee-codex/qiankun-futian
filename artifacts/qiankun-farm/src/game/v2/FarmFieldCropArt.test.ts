import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FarmFieldCropArt, getFarmCropPositions, getFarmCropImageStyle, getFarmCropRows, getFarmCropStage, type FarmCropStage } from "./FarmFieldCropArt";
import { SCENE_LAYOUTS } from "./sceneInteractionRuntime";

it("draws precisely the persisted number of plants in balanced centred rows", () => {
  for (let count = 1; count <= 20; count++) {
    const rows = getFarmCropRows(count);
    expect(rows.reduce((total, row) => total + row, 0)).toBe(count);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1);
  }
  expect(getFarmCropRows(1)).toEqual([1]);
  expect(getFarmCropRows(10)).toEqual([5,5]);
  expect(getFarmCropRows(15)).toEqual([5,5,5]);
  expect(getFarmCropRows(20)).toEqual([5,5,5,5]);
  expect(getFarmCropRows(3, 5)).toEqual([2, 1]);
  expect(getFarmCropRows(0)).toEqual([]);
  expect(getFarmCropRows(21)).toEqual([]);
});
it("keeps the original timestamps and stage thresholds as a visual projection", () => {
  expect([-.1, 0, .249, .25, .499, .5, .749, .75, 1].map(value => getFarmCropStage(value, false)))
    .toEqual([0, 0, 0, 25, 25, 50, 50, 75, 75]);
  expect(getFarmCropStage(1, true)).toBe(100);
});
it("follows the painted soil quadrilateral, with wider foreground rows and centred partial rows", () => {
  for (const layout of Object.values(SCENE_LAYOUTS)) {
    for (const [i, soil] of layout.plotSoil.entries()) {
      const land = layout.lands[i];
      const center = layout.plotArtCenters[i];
      const box = [land.w * layout.plotArtSize[0] / 100, land.h * layout.plotArtSize[1] / 100] as const;
      const [tl,tr,br,bl] = soil;
      for (let count = 1; count <= 20; count++) {
        const rows = getFarmCropPositions(getFarmCropRows(count), soil, center, box);
        expect(rows.flat()).toHaveLength(count);
        const points = rows.flat().map(p => [center[0] + (p.x-50)*box[0]/100, center[1] + (p.y-50)*box[1]/100]);
        for (const [x,y] of points) {
          const cross = (a: readonly number[], b: readonly number[]) => (b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0]);
          expect([cross(tl,tr), cross(tr,br), cross(br,bl), cross(bl,tl)].every(v=>v>0)).toBe(true);
        }
        rows.forEach(row => {
          const [first, last] = [row[0], row[row.length-1]];
          expect(first.x).toBeLessThanOrEqual(last.x);
          expect(row.every(p => p.w === first.w && p.h === first.h)).toBe(true);
        });
      }
      const positions = getFarmCropPositions([5,5,5,5], soil, center, box);
      const [back,front] = [positions[0],positions[3]];
      expect(front[4].x-front[0].x).toBeGreaterThan(back[4].x-back[0].x);
      expect(back[0].y).toBeLessThan(front[0].y);
      expect(getFarmCropPositions([1],soil,center,box)[0][0]).toMatchObject({x:50,y:50});
    }
  }
});

it("renders six unique seed silhouettes only at the seed stage", () => {
  const soil = Object.values(SCENE_LAYOUTS)[0].plotSoil[0];
  const center = [50, 50] as const;
  const box = [30, 20] as const;
  const markupFor = (landId: number, stage: FarmCropStage, quantity = 1) =>
    renderToStaticMarkup(createElement(FarmFieldCropArt, { landId, stage, quantity, soil, center, box }));
  const silhouettes = Array.from({length: 6}, (_, i) => {
    const html = markupFor(i + 1, 0);
    expect(html).toContain('data-seed-kind="' + (i + 1) + '"');
    return html.match(/<path d="([^"]+)"/)?.[1];
  });
  expect(silhouettes.every(Boolean)).toBe(true);
  expect(new Set(silhouettes).size).toBe(6);
  expect(markupFor(6, 0, 2).match(/data-seed-kind="6"/g)).toHaveLength(2);
  for (const stage of [25, 50, 75, 100] as const) {
    expect(markupFor(6, stage)).not.toContain("data-seed-kind");
  }
});

it("moves the first field's first planted row back while retaining an orderly centred layout", () => {
  for (const layout of Object.values(SCENE_LAYOUTS)) {
    const soil = layout.plotSoil[0], center = layout.plotArtCenters[0];
    const box = [layout.lands[0].w * layout.plotArtSize[0] / 100, layout.lands[0].h * layout.plotArtSize[1] / 100] as const;
    const ordinary = getFarmCropPositions([5, 5, 5, 5], soil, center, box);
    const first = getFarmCropPositions([5, 5, 5, 5], soil, center, box, 1);
    expect(first[0][2].y).toBeLessThan(ordinary[0][2].y - 4);
    expect(first[3][2].y).toBeGreaterThan(ordinary[3][2].y);
    expect(getFarmCropPositions([1], soil, center, box, 1)[0][0]).toMatchObject({ x: 50, y: 50 });
  }
});

it("sizes visible plant crowns without stretching or inflating the younger stages", () => {
  for (const layout of Object.values(SCENE_LAYOUTS)) {
    for (const [i, count] of [20, 10, 6, 4, 3, 1].entries()) {
      const land = layout.lands[i];
      const box = [land.w * layout.plotArtSize[0] / 100, land.h * layout.plotArtSize[1] / 100] as const;
      const positions = getFarmCropPositions(getFarmCropRows(count, i + 1), layout.plotSoil[i], layout.plotArtCenters[i], box, i + 1);
      for (const { canopy, pitch } of positions.flat()) {
        const middle = getFarmCropImageStyle(i + 1, 50, canopy, box);
        const later = getFarmCropImageStyle(i + 1, 75, canopy, box);
        const mature = getFarmCropImageStyle(i + 1, 100, canopy, box);
        expect(middle.visibleHeight / mature.visibleHeight).toBeCloseTo(.47);
        expect(later.visibleHeight / mature.visibleHeight).toBeCloseTo(.77);
        expect(mature.visibleWidth).toBeLessThanOrEqual(pitch);
        expect(parseFloat(mature.style.maxHeight as string) / parseFloat(mature.style.width as string) * box[1] / box[0]).toBeCloseTo(1.5);
        if (i === 2 || i === 4) expect(mature.visibleHeight).toBeGreaterThan(31);
      }
    }
  }
});
