import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
test('both Portal controls use the same scene-derived top and safe insets', () => {
 const css = read('../../index.css');
 assert.match(css, /--farm-hud-edge:\s*16px/);
 assert.match(css, /--farm-hud-right:\s*calc\(max\(var\(--farm-hud-scene-right[^;]+safe-area-inset-right[^;]+var\(--farm-hud-edge\)\)/);
 assert.match(css, /--farm-hud-left:\s*calc\(max\(var\(--farm-hud-scene-left[^;]+safe-area-inset-left[^;]+var\(--farm-hud-edge\)\)/);
 assert.match(css, /\.farm-v2-hud-layer > :is\(\.farm-v2-coin-hud, \.farm-v2-corner-tools\)\s*\{[^}]+top:\s*var\(--farm-hud-top\)/);
 assert.match(read('./FarmV2AuthenticatedView.tsx'), /<FarmHudLayer sceneRef=\{sceneToolsAnchor\}>/);
});
test('coin keeps the image and numeric balance and adds an accessible caption once', () => {
 const tsx=read('./FarmCoinBalanceHud.tsx');
 assert.match(tsx, /farm-v2-coin-hud__value/);
 assert.match(tsx, /className="farm-v2-coin-hud__caption" aria-hidden="true">福田金幣</);
 assert.match(tsx, /reward-coins\.webp/);
});
