import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = fileURLToPath(new URL(".", import.meta.url));
const source = fileURLToPath(new URL("../../", import.meta.url));

type Manifest = { sha256: string; bytes: number; ranges: [number, number][] };

const manifest = JSON.parse(readFileSync(join(dir, "farm-v2-noto-sans-tc.glyphs.json"), "utf8")) as Manifest;
const covered = new Set<number>();
for (const [from, to] of manifest.ranges) {
  for (let cp = from; cp <= to; cp += 1) covered.add(cp);
}

function sourceFiles(path: string): string[] {
  return readdirSync(path).flatMap(name => {
    const next = join(path, name);
    if (statSync(next).isDirectory()) return name === "node_modules" ? [] : sourceFiles(next);
    // Test names never reach the screen, so they must not inflate the subset.
    if (/\.test\.(ts|tsx)$/.test(name)) return [];
    return /\.(ts|tsx|css|html)$/.test(name) ? [next] : [];
  });
}

/** Every CJK glyph the UI can render must exist in the bundled subset. */
describe("bundled Noto Sans TC subset", () => {
  it("matches the glyph manifest", () => {
    const bytes = readFileSync(join(dir, "farm-v2-noto-sans-tc.woff2"));
    expect(bytes.length).toBe(manifest.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest.sha256);
  });

  it("declares the shipped face on the global entry, not on a single panel", () => {
    const css = readFileSync(join(source, "index.css"), "utf8");
    expect(css).toContain('font-family: "Noto Sans TC"');
    expect(css).toContain("./game/v2/farm-v2-noto-sans-tc.woff2");
    // A bare `serif` fallback resolves to MingLiU on Windows.
    expect(css).not.toMatch(/'Noto Sans TC', serif/);
    expect(css).not.toMatch(/MingLiU|PMingLiU|細明體/);
  });

  it("covers every glyph used by the UI", () => {
    const missing = new Set<string>();
    for (const file of sourceFiles(source)) {
      for (const char of readFileSync(file, "utf8")) {
        const cp = char.codePointAt(0) ?? 0;
        const isCjk = (cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff);
        if (isCjk && !covered.has(cp)) missing.add(char);
      }
    }
    expect([...missing].sort().join("")).toBe("");
  });
});
