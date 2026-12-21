import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "../../../..");
const manifest = JSON.parse(
  readFileSync(join(root, "docs/sql/candidates/install-order.json"), "utf8"),
) as { order: string[]; archived: string[]; rollbackOnly: string[] };

describe("farm coin migration install order", () => {
  it("lists only files that exist", () => {
    for (const file of [...manifest.order, ...manifest.archived, ...manifest.rollbackOnly])
      expect(existsSync(join(root, file)), file).toBe(true);
  });

  it("never installs an archived or rollback file", () => {
    for (const file of manifest.order) {
      expect(file).not.toMatch(/rollback/i);
      expect(manifest.archived).not.toContain(file);
      expect(manifest.rollbackOnly).not.toContain(file);
    }
  });

  it("keeps the candidate order monotonic", () => {
    const numbers = manifest.order.map((f) => Number(/(\d{4})_/.exec(f)?.[1] ?? NaN));
    expect(numbers.every((n) => Number.isFinite(n))).toBe(true);
    expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
  });
});
