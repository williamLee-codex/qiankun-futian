import { expect, it } from "vitest";
import { farmArtworkAliases, farmArtworkPath, farmArtworkUrl } from "./farmArtworkAliases";
import { farmWarmupPaths } from "./FarmBackgroundImageWarmup";

it("maps all 26 canonical image filenames to distinct portable URLs without changing unrelated paths", () => {
  const aliases = Object.entries(farmArtworkAliases);
  expect(aliases).toHaveLength(26);
  expect(new Set(aliases.map(([, alias]) => alias)).size).toBe(26);
  for (const [legacy, alias] of aliases) {
    expect(legacy).toMatch(/[^\x00-\x7F]/);
    expect(alias).toMatch(/^images\/farm\/[a-z-]+\/[a-z-]+\.(?:png|webp)$/);
    expect(farmArtworkUrl(legacy, "/farm-v2/")).toBe("/farm-v2/" + alias);
  }
  expect(farmArtworkPath("images/farm/items/seeds/seed-1.png")).toBe("images/farm/items/seeds/seed-1.png");
  expect(farmArtworkPath("constructor")).toBe("constructor");
  expect(farmArtworkUrl("images/farm/characters/農夫-男.png", "/")).toBe("/images/farm/characters/farmer-male.png");
});

it("warms aliases once even when the release inventory contains both filenames", () => {
  const files = Object.fromEntries(Object.entries(farmArtworkAliases).flatMap(([original, alias]) => [[original, "hash"], [alias!, "hash"]]));
  for (const wide of [true, false]) {
    const paths = farmWarmupPaths(files, wide);
    expect(paths).toHaveLength(26);
    expect(paths.every((value) => !/[^\x00-\x7F]/.test(value))).toBe(true);
  }
});
