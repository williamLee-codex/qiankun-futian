import { expect, it } from "vitest";
import { getFarmCropRows, getFarmCropStage } from "./FarmFieldCropArt";

it("draws precisely the persisted number of plants in balanced centred rows", () => {
  for (let count = 1; count <= 20; count++) {
    const rows = getFarmCropRows(count);
    expect(rows.reduce((total, row) => total + row, 0)).toBe(count);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1);
  }
  expect(getFarmCropRows(1)).toEqual([1]);
  expect(getFarmCropRows(0)).toEqual([]);
  expect(getFarmCropRows(21)).toEqual([]);
});
it("keeps the original timestamps and stage thresholds as a visual projection", () => {
  expect([-.1, 0, .249, .25, .499, .5, .749, .75, 1].map(value => getFarmCropStage(value, false)))
    .toEqual([0, 0, 0, 25, 25, 50, 50, 75, 75]);
  expect(getFarmCropStage(1, true)).toBe(100);
});