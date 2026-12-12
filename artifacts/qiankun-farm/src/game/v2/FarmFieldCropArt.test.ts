import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FarmFieldCropArt, getFarmCropPositions, getFarmCropImageStyle, getFarmCropRows, getFarmCropStage, getFarmCropVisibleHeight, type FarmCropStage } from "./FarmFieldCropArt";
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
    renderToStaticMarkup(createElement(FarmFieldCropArt, { landId, stage, quantity, soil, center, box, sceneSize: [1215,1295] as const }));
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

it("gives all six fields the same visible mature height, regardless of planting count", () => {
  for (const layout of Object.values(SCENE_LAYOUTS)) {
    const sceneHeight = layout.plotArtSize[1];
    const target = getFarmCropVisibleHeight(100);
    expect(target).toBe(67.5);
    for (const [i, plot] of layout.lands.entries()) {
      const landId = i + 1;
      const box = [plot.w * layout.plotArtSize[0] / 100, plot.h * sceneHeight / 100] as const;
      for (const quantity of [1, 3, 6, 10, 20]) {
        for (const stage of [25, 50, 75, 100] as const) {
          const html = renderToStaticMarkup(createElement(FarmFieldCropArt, {
            landId, quantity, stage, sceneSize: layout.plotArtSize, box,
            soil: layout.plotSoil[i], center: layout.plotArtCenters[i],
          }));
          const heights = [...html.matchAll(/data-crop-visible-height="([^"]+)"/g)].map(m => Number(m[1]));
          expect(heights).toHaveLength(quantity);
          for (const height of heights) expect(height/target).toBeCloseTo(({25:.1,50:.3,75:.6,100:1})[stage]);
        }
      }
      const plant = getFarmCropImageStyle(landId, target, layout.plotArtSize[0]);
      expect(plant.style.height).toMatch(/cqw$/); expect(parseFloat(plant.style.height as string) / parseFloat(plant.style.width as string)).toBeCloseTo(1.5);
    }
    expect(getFarmCropVisibleHeight(0)).toBeLessThan(getFarmCropVisibleHeight(25));
  }
});
it("supplies visible artwork for field two before its growing crop image decodes or if it fails", () => {
  const layout = SCENE_LAYOUTS.mobile;
  expect(getFarmCropVisibleHeight(0)).toBeCloseTo(5.4);
  for (const stage of [25, 50, 75, 100] as const) {
    const html = renderToStaticMarkup(createElement(FarmFieldCropArt, {
      landId: 2, stage, quantity: 1, soil: layout.plotSoil[1],
      center: layout.plotArtCenters[1], box: [169, 110], sceneSize: layout.plotArtSize,
    }));
    expect(html).toContain('class="farm-v2-crop-fallback"');
    expect(html).toContain('data-crop-art="fallback"');
    expect(html).toContain('data-sprout-contrast="light-on-blue"');
    expect(html).toContain('stroke="#14252a"');
  }
});

it("keeps the shared visible plant root within the soil at the ten-percent foreground offset", () => {
  for (const layout of Object.values(SCENE_LAYOUTS)) {
    for (const [i, soil] of layout.plotSoil.entries()) {
      const r = layout.lands[i], center = layout.plotArtCenters[i];
      const box = [r.w * layout.plotArtSize[0] / 100, r.h * layout.plotArtSize[1] / 100] as const;
      const [tl,tr,br,bl] = soil;
      for (const count of [1,2,3,4,6,10,15,20]) {
        const rows = getFarmCropRows(count, i+1);
        const original = getFarmCropPositions(rows,soil,center,box,i+1).flat();
        const lowered = getFarmCropPositions(rows,soil,center,box,i+1,0.10).flat();
        expect(lowered).toHaveLength(count);
        lowered.forEach((p,index) => {
          expect(p.y).toBeGreaterThan(original[index].y);
          const x=center[0]+(p.x-50)*box[0]/100, y=center[1]+(p.y-50)*box[1]/100;
          const cross=(a:readonly number[],b:readonly number[])=>(b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0]);
          expect([cross(tl,tr),cross(tr,br),cross(br,bl),cross(bl,tl)].every(k=>k>0)).toBe(true);
        });
      }
    }
  }
});