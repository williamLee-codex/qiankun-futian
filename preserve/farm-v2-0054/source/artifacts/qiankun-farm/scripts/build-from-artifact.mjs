import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Rebuilds the immutable Farm V2 0054 production artifact from the preserved
// bytes. The approved coin icon is emitted as the pre-matte RGB original so
// that scripts/remove-approved-coin-matte.mjs in imperial-compass-platform can
// re-derive the exact published RGBA file.
const here = dirname(fileURLToPath(import.meta.url));
const artifactDir = resolve(here, "../../../../artifact");
const distDir = resolve(here, "../dist/public");
const COIN = "images/farm/coin-conversion.png";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function chunk(tag, body) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(tag, "ascii"), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

function decodeRgba(source) {
  if (!source.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("INVALID_PNG");
  let width, height, depth, color, interlace;
  const idat = [];
  for (let p = 8; p < source.length; ) {
    const n = source.readUInt32BE(p);
    const tag = source.toString("ascii", p + 4, p + 8);
    const body = source.subarray(p + 8, p + 8 + n);
    if (tag === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      color = body[9];
      interlace = body[12];
    }
    if (tag === "IDAT") idat.push(body);
    p += n + 12;
    if (tag === "IEND") break;
  }
  if (depth !== 8 || color !== 6 || interlace !== 0) throw new Error("UNEXPECTED_RGBA_FORMAT");
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const offset = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? pixels[offset + x - 4] : 0;
      const up = y ? pixels[offset - stride + x] : 0;
      const ul = y && x >= 4 ? pixels[offset - stride + x - 4] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const q = left + up - ul;
        const a = Math.abs(q - left), b = Math.abs(q - up), c = Math.abs(q - ul);
        predictor = a <= b && a <= c ? left : b <= c ? up : ul;
      } else if (filter !== 0) throw new Error("PNG_FILTER_UNSUPPORTED");
      pixels[offset + x] = (raw[p++] + predictor) & 255;
    }
  }
  return { width, height, pixels };
}

function encodeRgb({ width, height, pixels }) {
  const stride = width * 3;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + stride);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const src = y * width * 4 + x * 4;
      const dst = row + 1 + x * 3;
      raw[dst] = pixels[src];
      raw[dst + 1] = pixels[src + 1];
      raw[dst + 2] = pixels[src + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

if (!existsSync(artifactDir)) throw new Error(`PRESERVED_ARTIFACT_MISSING: ${artifactDir}`);
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
cpSync(artifactDir, distDir, { recursive: true });

const coinPath = join(distDir, COIN);
writeFileSync(coinPath, encodeRgb(decodeRgba(readFileSync(coinPath))));
console.log("Farm V2 0054 artifact rebuilt from preserved production bytes");
