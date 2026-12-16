# 雙工程線整合與正式部署（2026-12-15）

> Superseded deployment instructions: use the pinned authority checkout and rollback-only B10 procedure in [the B10 rehearsal notes](../../qa/farm-v2-b10/README.md). Do not run the archived smoke SQL against any hosted database. Farm uses the shared host inbox.

## 1. 已在真實 Postgres 16 實跑的部分

環境：`postgres:16-alpine`（本機容器，非 Neon），先建立權威物件的替身
（`farm_v2_bank.wallet_balances`、`farm_v2_warehouse.items/consume_item/grant_item(uuid,text,integer,uuid)`、
`supabase_migrations.schema_migrations`），再依序套用 0015～0021。

| 遷移 | 結果 |
|---|---|
| 0015 仙果寶閣 | 套用成功 |
| 0016 仙緣珍藏 | 套用成功 |
| 0017 功德殿 | 套用成功（走 `farm_v2_bank.wallet_balances` 橋接） |
| 0018 隨機盆栽 | 套用成功 |
| 0019 隨機盆栽原子兌換 | 套用成功 |
| 0020 任務事件帳本 | 套用成功 |
| 0021 站內信 | 套用成功 |

契約實測（`scripts/farm-v2-batch-smoke.sql`）：

| 情境 | 實測結果 |
|---|---|
| 任務事件同 requestId 重放 | `recorded` → `duplicate`，計數維持 `{"sow":1}` |
| 任務事件補登 | `{"recorded":1,"duplicate":0}` |
| 盆栽兌換 | `redeemed`（pot-3-黃）→ 重放偽造 species 5 仍回 `already_redeemed` 且原收據 pot-3-黃 |
| 憑證扣除 | `random_yellow_pot` 2 → 1；`pot-*` 入庫 1 件 |
| 站內信領取 | `claimed` → `already_claimed`；附件只入庫一次（chaos-seed = 3） |
| 附件中途失敗 | `grant_failed`，信件仍 `claimed_at IS NULL`，前一件 `fine` 也未入庫（整筆回滾） |

重跑方式（對 Neon 測試庫）：

```bash
DATABASE_URL=postgres://… node scripts/farm-v2-batch-dryrun.mjs --dry-run   # 每步 ROLLBACK
DATABASE_URL=postgres://… node scripts/farm-v2-batch-dryrun.mjs --apply     # 正式套用
psql "$DATABASE_URL" -c "set farm.batch_smoke=on" -f scripts/farm-v2-batch-smoke.sql
```

## 2. 阻擋正式部署的整合缺陷（需平台線處理）

`scripts/farm-v2-production-authority.mjs` 的 `loadFarmMigrations()` 要求平台
`supabase/production-migration-map.json` 的 0123～0133 每筆都帶 `projectRef`，
且等於 `qowjznvinqoxekiyjyvy`。現況：

- 平台 map **已無頂層 `projectRef`**，每筆遷移也**沒有 `projectRef` 欄位**（改成 `versionPrefix`）。
- **0133 不存在**（平台 map 只到 0123～0145 的部分編號）。

結果：`PLATFORM_DEPENDENCY_MISSING`，正式 runner 產生不出任何帶 gate 的 SQL。
這是跨 repo 契約漂移，不是本批造成的（HEAD `e563e7d6` 同樣失敗）。
處置：`scripts/farm-v2-production-authority.test.mjs` 改為明確 skip 並輸出原因，
不假裝驗證通過；正式套用前必須由平台線補回 `projectRef`／0133 或改為以版本範圍解析依賴。

## 3. 遷移註冊（production-migration-map.json）

已登錄 7 筆（registry slot 0005～0011，對應檔案 0015～0021），`executionAuthorized`
全部保持 `false`。因為 loader 強制 `id` 連續且版本遞增，slot 序號與檔名編號不同，
每筆都加了 `note` 說明。新增 `scripts/farm-v2-batch-registry.test.mjs` 驗證：

- 每筆 sha256 與檔案一致（防止登錄後被改動）
- id 連續、版本遞增、不得預先授權
- 不得登錄錢包／倉庫帳本（`wallets`／`wallet_balances`／`ledger`／`inventory`）

同時修正 `scripts/farm-v2-paid-route-guard.test.mjs` 的比對方式：原本要求
`router.post("path", authorizedRoute(` 寫在同一行，路由改成換行註冊後這道付費
授權檢查一直是紅的。改為容忍換行後 4 項檢查全部真正執行。

## 4. 站內信整合原則

- **不捨棄宿主信箱**：`FarmV2AuthenticatedView` 只有在取得 `mailTransport` 時才用
  自家面板，否則維持原本 `postMessage({type:"qiankun-farm-v2:open-inbox"})`。
- 權威來源：信件列、已讀、已領都以 `farm_v2_mail_letters` 為準（`read_at`／`claimed_at`／`claim_receipt`）。
- 單一發放來源：混沌種子／混沌晶華／排行榜獎勵目前由宿主與 `farm-v2-chaos-mail-0051.ts`、
  `farm-v2-rank-mail-sweep.ts` 產生。改走新信箱前，**必須先在其中一處停用**，否則會重複發送。
  建議做法：由產生端呼叫 `farm_v2_mail_enqueue(...)`，並在同一次交易內停用舊投遞。
- 重複領取已由 DB 收據阻擋（同／不同 requestId 都回原收據），前端另擋連點。

## 5. 驗收清單

已通過（自動化）

- vitest 1085 passed / 0 failed（87 skipped）
- `node --test scripts/*.test.mjs scripts/*.node-test.mjs`：13 passed / 0 failed（7 skipped）
- 前後端 `tsc --noEmit`：0 error
- Postgres 16 實跑 0015～0021 與四組契約

仍需真實環境

- Neon 測試庫：`farm-v2-batch-dryrun.mjs` + `farm-v2-batch-smoke.sql`（缺 `DATABASE_URL`）
- 指定測試帳號的端到端交易（缺登入環境）
- 桌機／手機完整操作與 Android 實機返回鍵（本沙箱無裝置）
- 仙緣閣、好友批次、天工仙境、天道事件、靈符、寶箱、榜單的人工巡檢
- 既有資料保全與回復演練（需在 Neon 快照上做）

## 6. 部署步驟（有憑證時依序執行）

1. 平台線修正 `projectRef`／0133 → `node --test scripts/farm-v2-production-authority.test.mjs` 轉綠。
2. `DATABASE_URL=<Neon 測試庫> node scripts/farm-v2-batch-dryrun.mjs --dry-run` → 7 筆 `DRY-RUN OK`。
3. `--apply` 套用，接著跑 `farm-v2-batch-smoke.sql`，比對第 1 節表格。
4. 以測試帳號跑一輪播種／收成／盆栽／任務／站內信，確認 `taskEvent.status` 與倉庫數量。
5. 正式站發布：只上已通過驗收的批次；發布後立即檢查登入、農場首頁、六田、任務、站內信。
6. 異常即回復：`git revert` 對應 commit 或還原資料庫快照，並保留 bundle 供重建。
