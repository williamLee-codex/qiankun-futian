import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TERRACE_LAYERS } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Spec";

const apiSrc = join(process.cwd(), "artifacts/api-server/src");
const read = (p: string) => readFileSync(p, "utf8");
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);

const files = walk(apiSrc);
const isTest = (p: string) => p.includes(".test.");

describe("天工仙境 664 正式權威資料來源", () => {
  it("keeps one authoritative layer definition", () => {
    const redefinitions = files
      .filter((p) => !isTest(p))
      .filter((p) => /(?:const|let|var)\s+TERRACE_LAYERS\s*=/.test(read(p)));
    expect(redefinitions).toEqual([]);
    expect(Object.keys(TERRACE_LAYERS).length).toBeGreaterThan(0);
  });

  it("has the server read layers from the shared spec instead of its own numbers", () => {
    for (const name of ["farm-v2-terrace-grid-authority.ts", "farm-v2-terrace-grid-writes.ts"]) {
      const src = read(join(apiSrc, "routes", name));
      expect(src).toMatch(/from "\.\.\/\.\.\/\.\.\/qiankun-farm\/src\/game\/v2\/terrace664\/terrace664Spec"/);
      expect(src).toMatch(/TERRACE_LAYERS/);
    }
  });

  it("gates every 664 write path behind the single player-facing enable switch", () => {
    const gated = ["farm-v2-terrace-grid-boards.ts", "farm-v2-terrace-grid-quests.ts"];
    for (const name of gated) {
      expect(read(join(apiSrc, "routes", name))).toContain("FARM_V2_TERRACE_GRID_664_ENABLED");
    }
    const flags = new Set(
      files.filter((p) => !isTest(p)).flatMap((p) => (read(p).match(/FARM_V2_TERRACE_GRID_664_[A-Z_]+/g) ?? [])),
    );
    expect([...flags].sort()).toEqual(["FARM_V2_TERRACE_GRID_664_ENABLED"]);
  });
});
