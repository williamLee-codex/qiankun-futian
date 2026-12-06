import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dailyReward, perfectReward, rewardStage } from "./sign-in-v21.mjs";

test("all seven stage boundaries and the upper cap", () => {
  for (const [period, stage] of [[1, 1], [2, 2], [3, 2], [4, 3], [6, 3], [7, 4], [12, 4], [13, 5], [24, 5], [25, 6], [36, 6], [37, 7], [1000, 7]]) {
    assert.equal(rewardStage(period), stage);
  }
  for (const invalid of [0, -1, 1.5, Infinity, NaN]) {
    assert.throws(() => rewardStage(invalid), RangeError);
  }
});

test("catalog has 210 explicitly defined daily cells with valid quantities", () => {
  const catalog = JSON.parse(readFileSync(new URL("./sign-in-v21.json", import.meta.url)));
  assert.equal(catalog.daily.length, 30);
  for (const [index, row] of catalog.daily.entries()) {
    assert.equal(row.day, index + 1);
    assert.equal(row.stages.length, 7);
    for (let stage = 1; stage <= 7; stage++) {
      const resolved = dailyReward(stage, row.day);
      assert.equal(resolved.item, row.item);
      assert.ok(Number.isSafeInteger(resolved.quantity) && resolved.quantity > 0);
      if (row.item === "random_pot") {
        assert.ok(["yellow", "mystic", "earth", "heaven", "immortal"].includes(resolved.grade));
      } else {
        assert.equal(resolved.grade, undefined);
      }
    }
  }
  assert.throws(() => dailyReward(1, 31), RangeError);
});

test("all 189 ordinary daily quantities match the approved schedule", () => {
  const quantities = {
    1:[10,12,14,16,18,20,25], 2:[1,2,2,3,3,4,5], 3:[1,1,2,2,3,3,4],
    4:[20,24,28,32,36,40,50], 5:[1,1,2,2,3,3,4], 6:[1,2,2,3,3,4,5],
    7:[30,36,42,48,54,60,75], 8:[2,3,4,5,6,7,8], 9:[1,1,2,2,3,3,4],
    10:[1,2,2,3,3,4,4], 11:[2,2,3,4,5,6,7], 12:[30,36,42,48,54,60,75],
    13:[2,3,3,4,4,5,6], 14:[2,3,3,4,4,5,6], 16:[2,2,3,4,5,6,7],
    17:[40,48,56,64,72,80,100], 18:[3,4,5,6,7,8,10], 19:[1,1,2,2,3,3,4],
    21:[3,4,5,6,7,8,10], 22:[50,60,70,80,90,100,125], 23:[3,4,5,6,7,8,10],
    24:[3,4,5,6,7,8,10], 25:[2,2,3,3,4,4,5], 26:[1,1,2,2,3,3,4],
    27:[60,72,84,96,108,120,150], 28:[5,6,7,8,9,10,12], 29:[5,6,7,8,9,10,12],
  };
  for (const [day, expected] of Object.entries(quantities)) {
    assert.deepEqual(expected.map((_, i) => dailyReward(i + 1, Number(day)).quantity), expected, "day " + day);
  }
});

test("random pot grades and counts match all 21 approved cells", () => {
  const expected = {
    15: ["yellow:1", "yellow:1", "yellow:2", "mystic:1", "mystic:2", "earth:1", "earth:2"],
    20: ["mystic:1", "mystic:1", "mystic:2", "earth:1", "earth:2", "heaven:1", "heaven:2"],
    30: ["earth:1", "earth:1", "earth:1", "earth:2", "heaven:1", "heaven:2", "immortal:1"],
  };
  for (const [day, expectedCells] of Object.entries(expected)) {
    assert.deepEqual(Array.from({ length: 7 }, (_, i) => {
      const value = dailyReward(i + 1, Number(day));
      return value.grade + ":" + value.quantity;
    }), expectedCells);
  }
});

test("all 35 approved perfect-attendance values resolve with stable keys", () => {
  const expected = [
    [200,3,2,2,1], [250,4,3,3,1], [300,5,4,4,1], [400,6,5,5,1],
    [500,8,6,6,1], [750,10,8,8,1], [1000,12,10,10,1],
  ];
  for (const [i, [coins, crystals, spirit_sand, jade_marrow, perfect_attendance_badge]] of expected.entries()) {
    assert.deepEqual(perfectReward(i + 1), { coins, crystals, spirit_sand, jade_marrow, perfect_attendance_badge });
  }
});
