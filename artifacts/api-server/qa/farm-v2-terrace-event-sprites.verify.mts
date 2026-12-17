import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eventArtName, eventArtPath, TERRACE_DAILY_ART } from "../../qiankun-farm/src/game/v2/terrace664/terrace664Spec.ts";
import { parseStrikeOutcome } from "../../qiankun-farm/src/game/v2/terrace664/terrace664Transport.ts";
const manifest = JSON.parse(readFileSync(new URL("../../qiankun-farm/docs/terrace-approved-media-20261217.json", import.meta.url), "utf8"));
const results = manifest.assets.filter((x: { runtimePath: string }) => x.runtimePath.startsWith("events/"));
assert.equal(results.length, 30);
const seen = new Set<string>();
for (const row of results) {
  const code = row.runtimePath.split("/")[1].slice(0,-4);
  assert(!seen.has(code)); seen.add(code);
  const title = row.sourcePath.split("/").at(-1).slice(3, -4);
  const tier = ["daily", "initial", "resonance", "manifest", "descent"].indexOf(code.split("-")[0]);
  if (tier === 0) assert.equal(TERRACE_DAILY_ART[code as keyof typeof TERRACE_DAILY_ART], title);
  else {
    assert.equal(eventArtPath("/", tier, "wording changed", code), "/images/farm/terrace/" + row.runtimePath);
    assert.equal(eventArtName(tier, "wording changed", code), title);
  }
  assert.equal(eventArtPath("/", tier === 4 ? 1 : tier + 1, title, code), null);
}
assert.equal(eventArtPath("/", 1, "靈障衝擊 1 格"), "/images/farm/terrace/events/initial-04.png");
assert.equal(eventArtPath("/", 1, "unknown text"), null);
assert.equal(eventArtPath("/", 1, "靈障衝擊 1 格", "ambient-04"), null);
const strike = { status: "ok", kind: "mark", damage: 1, barrier_left: 2, marks: 0, quota: { stamp_remaining: 2, assist_remaining: 0, remaining: 2 } };
for (const field of ["code", "event_code", "sprite_code"]) {
  const parsed = parseStrikeOutcome({...strike, event:{tier:1, at:0, label:"wording changed", [field]:"initial-04"}}).event;
  assert.equal(parsed?.code,"initial-04");
}
assert.equal(parseStrikeOutcome({...strike, event:{tier:1, at:0, label:"old"}}).event?.code,undefined);
console.log("30 inbox-original asset keys and strike wire compatibility passed");
