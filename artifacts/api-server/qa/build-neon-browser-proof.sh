#!/usr/bin/env bash
set -euo pipefail
VITE_FARM_API_BASE_URL=/api VITE_FARM_V2_FRIEND_ONE_CLICK_PROOF=0 VITE_FARM_V2_TERRACE_CHEST_ENABLED=0 pnpm --filter @workspace/qiankun-farm run build
npm install --prefix .qa-browser-deps --ignore-scripts --no-audit --no-fund --save-exact playwright-core@1.57.0 @sparticuz/chromium@143.0.4
NODE_ENV=production node artifacts/api-server/qa/build-b10-preview-login-proof.mjs
mkdir -p public
printf '%s' 'isolated browser test; no API routes' >public/index.html
