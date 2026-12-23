import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tiangongScene, tiangongSceneArt, tiangongScenes } from "./tiangongScenes";

const assets = fileURLToPath(new URL("../../../public/images/farm/tiangong/", import.meta.url));
const manifestPath = fileURLToPath(new URL("../../../../../docs/tiangong-backgrounds-20261219.json", import.meta.url));

type Entry = { code: string; scene: string; layout: "desktop" | "mobile"; file: string; width: number; height: number; sha256: string; bytes: number };
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { entries: Entry[] };

/** Reads the intrinsic size out of the WebP container itself. */
function webpSize(bytes: Buffer): { width: number; height: number } {
  const format = bytes.subarray(12, 16).toString("latin1");
  if (format === "VP8X") {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (format === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (format === "VP8 ") {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  throw new Error(`TIANGONG_UNKNOWN_WEBP:${format}`);
}

describe("approved 天工仙境 scene backgrounds", () => {
  it("ships 13 scenes with both layouts and nothing else", () => {
    expect(manifest.entries).toHaveLength(26);
    expect(new Set(manifest.entries.map(entry => entry.scene)).size).toBe(13);
    expect(manifest.entries.filter(entry => entry.layout === "desktop")).toHaveLength(13);
    expect(manifest.entries.filter(entry => entry.layout === "mobile")).toHaveLength(13);
    expect(tiangongScenes).toHaveLength(13);
    expect(tiangongScenes.map(scene => scene.code)).toEqual(
      Array.from({ length: 13 }, (_, index) => `TG-${String(index + 1).padStart(2, "0")}`),
    );
  });

  it.each(manifest.entries)("keeps $file byte-for-byte", entry => {
    const bytes = readFileSync(assets + entry.file);
    expect(bytes.length).toBe(entry.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
    expect(webpSize(bytes)).toEqual({ width: entry.width, height: entry.height });
  });

  it("keeps the registry in step with the delivered manifest", () => {
    for (const entry of manifest.entries) {
      const scene = tiangongScene(entry.code.slice(0, 5) as Parameters<typeof tiangongScene>[0]);
      const art = scene[entry.layout];
      expect({ label: scene.label, ...art }).toEqual({
        label: entry.scene, file: entry.file, width: entry.width, height: entry.height, sha256: entry.sha256,
      });
    }
  });

  it("serves the layout the viewport asks for, never a hand-picked device", () => {
    expect(tiangongSceneArt("TG-08", "desktop", "/")).toMatchObject({
      src: "/images/farm/tiangong/TG-08-D_tiangong-treasure-chest-desktop.webp", width: 1344, height: 756,
    });
    expect(tiangongSceneArt("TG-08", "mobile", "/base/")).toMatchObject({
      src: "/base/images/farm/tiangong/TG-08-M_tiangong-treasure-chest-mobile.webp", width: 756, height: 1344,
    });
  });
});
