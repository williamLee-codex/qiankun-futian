import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
test("startup does not prefetch unopened inventory panels", () => {
  assert.doesNotMatch(read("./FarmV2AuthenticatedView.tsx"), /useEffect\(preloadInventoryArt/);
  assert.doesNotMatch(read("./FarmInventoryPanel.tsx"), /new Image\(/);
});
test("wallet only requests approved art when the component mounts", () => {
  const source = read("./FarmCoinWallet.tsx");
  const declaration = source.indexOf("export function FarmCoinWallet");
  assert.ok(declaration > 0);
  assert.doesNotMatch(source.slice(0, declaration), /new Image\(/);
  assert.match(source.slice(declaration), /art\.src = ART_SRC/);
});
