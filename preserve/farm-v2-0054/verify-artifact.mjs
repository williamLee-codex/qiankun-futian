import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const artifact = join(root, "artifact");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(relative(artifact, full));
  }
  return out;
}

const present = walk(artifact).sort();
const expected = Object.keys(manifest.files).sort();
const missing = expected.filter((p) => !present.includes(p));
const unexpected = present.filter((p) => !expected.includes(p));
const mismatched = expected.filter((p) => {
  const bytes = readFileSync(join(artifact, p));
  return createHash("sha256").update(bytes).digest("hex") !== manifest.files[p].sha256;
});

console.log(`files: ${present.length}/${manifest.fileCount}`);
console.log(`missing: ${missing.length}`);
console.log(`unexpected: ${unexpected.length}`);
console.log(`sha256 mismatched: ${mismatched.length}`);
for (const p of [...missing, ...unexpected, ...mismatched].slice(0, 20)) console.log(`  ${p}`);

if (missing.length || unexpected.length || mismatched.length || present.length !== manifest.fileCount) {
  console.error("ARTIFACT_VERIFICATION_FAILED");
  process.exit(1);
}
console.log("Farm V2 0054 production artifact verified against preserved manifest");
