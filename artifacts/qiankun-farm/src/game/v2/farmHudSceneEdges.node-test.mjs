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

test('exterior HUD offsets never carry into own or visited cave; mobile retains old fixed band', () => {
 const css = read('../../index.css');
 const prefix = 'body:not(:has(.farm-v2-interaction.cave-open)):has(.farm-v2-scene-tools-anchor .farm-v2-canvas.exterior)';
 assert.ok(css.includes(prefix + ' .farm-v2-hud-layer > :is(.farm-v2-coin-hud, .farm-v2-corner-tools)'));
 assert.ok(css.includes(prefix + ' .farm-v2-hud-layer > .farm-v2-coin-hud { left: var(--farm-hud-left); }'));
 assert.ok(css.includes(prefix + ' .farm-v2-hud-layer > .farm-v2-corner-tools { right: var(--farm-hud-right) !important; }'));
 assert.doesNotMatch(css, /(?:^|\n)\.farm-v2-hud-layer > :is\(\.farm-v2-coin-hud, \.farm-v2-corner-tools\)\s*\{/);
 assert.match(css, /\.farm-v2-corner-tools\{position:fixed;/);
 assert.match(css, /\.farm-v2-coin-hud\{position:fixed;/);
 assert.match(css, /body:has\(\.farm-v2-hud-layer > \.farm-v2-corner-tools\) \.farm-v2-interaction\.desktop\.cave-open > \.farm-v2-cave-viewport\s*\{\s*padding-top: clamp\(0px, calc\(\(100dvh \* 1670 \/ 941 \+ 500px - 100vw\) \* 941 \/ 1670\), calc\(160px \+ env\(safe-area-inset-top, 0px\)\)\);/);
 // Same desktop canvas ratio as the native fit rule; no gameplay/art coordinates change.
 assert.match(read('./FarmSceneInteractionLayer.tsx'), /const caveSize = desktop \? \{ width: 1670, height: 941 \}/);
});

test('desktop cave safety is either the unchanged side gutter or a cleared top band', () => {
 const ratio=1670/941, gutter=250, band=160;
 for(const [width,height] of [[768,600],[1024,768],[1280,720],[1366,768],[1440,900],[1920,1080],[2200,1080],[2560,1080],[3440,1440]]){
  const reserve=Math.min(band,Math.max(0,(height*ratio+2*gutter-width)/ratio));
  const actualWidth=Math.min(width,(height-reserve)*ratio), side=(width-actualWidth)/2;
  assert.ok(side+0.001>=gutter||reserve===band, `${width}x${height}: side=${side}, reserve=${reserve}`);
  assert.ok(reserve>=0&&reserve<=band);
 }
 assert.equal(Math.min(band,Math.max(0,(1080*ratio+2*gutter-2560)/ratio)),0);
});

test('six HUD captions share a readable compact type style and retain all original icons', () => {
 const tsx=read('./FarmV2AuthenticatedView.tsx');
 const hud=tsx.slice(tsx.indexOf('<div className="farm-v2-corner-tools"'),tsx.indexOf('</FarmHudLayer>'));
 assert.equal((hud.match(/className="farm-tool-caption(?: farm-task-launcher-caption)?"/g)||[]).length,6);
 assert.match(hud,/farm-recurring-dot/);
 const css=read('../../index.css');
 assert.match(css,/--farm-tool-width-base:\s*156px/);
 assert.match(css,/--farm-tool-width-base:\s*144px/);
 assert.match(css,/--farm-tool-scale:\s*1\.3/);
 assert.match(css,/\.farm-tool-caption\s*\{[^}]*font-family:[^}]*Noto Sans TC[^}]*text-align:\s*center/);
});
