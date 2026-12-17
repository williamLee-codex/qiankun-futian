#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${TERRACE_GRID_SOURCE:?Unpacked known shared grid ZIP}"
: "${TERRACE_SCENES:?Existing full handoff ZIP}"
: "${TERRACE_EXTRA_ART:?Existing additional terrain ZIP}"
: "${TERRACE_CHROMIUM:?Executable Chromium headless shell}"
: "${NODE_PATH:?Dependency directories containing esbuild/react/react-dom/playwright-core}"
work="$(mktemp -d /tmp/terrace-hp-proof.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p public/art
cp -r "$TERRACE_GRID_SOURCE/grid-ui" .
cp "$here/fixture.tsx" .
cp "$here/fixture.html" public/index.html
cp "$here/verify-hp.cjs" .
git apply "$here/grid-664.patch"
cp -r grid-ui baseline
mkdir -p baseline-src
mv baseline baseline-src/grid-ui
cp fixture.tsx baseline-src/
git apply --check "$here/hp-mobile.patch"
git apply "$here/hp-mobile.patch"
sed 's/bundle\./baseline./g' public/index.html > public/baseline.html
python3 "$here/prepare-art.py" "$TERRACE_SCENES" "$TERRACE_EXTRA_ART" public/art > ORIGINAL-ART-SHA256SUMS
node - <<'JS'
const e=require('esbuild');
for(const [entry,name] of [['fixture.tsx','bundle'],['baseline-src/fixture.tsx','baseline']])
 e.buildSync({entryPoints:[entry],bundle:true,outdir:'public',entryNames:name,jsx:'automatic',nodePaths:process.env.NODE_PATH.split(require('node:path').delimiter)});
JS
if TERRACE_MODE=red node verify-hp.cjs > red.log 2>&1; then echo "Expected the old CSS to clip"; exit 12; fi
grep -F 'red proves the original clip:119' red.log
node --test grid-ui/terraceBoardProjection.test.mts grid-ui/terraceSceneLayout.test.mts
node verify-hp.cjs
