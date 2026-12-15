# 琳琅閣 50 件系列整合規格（2026-12-15）

- SERIES 1 清雅逸居 DF001–010、SERIES 2 靈韻仙居 DF011–020、SERIES 3 星華秘境 DF021–030、SERIES 4 九霄天境 DF031–040、SERIES 5 諸天神境 DF041–050。每系列 10 件，全部屬於遊戲 V2，沒有改版或日期限制；先取得前一系列 8 種不同陳設才解鎖下一系列。既有 DF001–018 購買權與售價不變。
- 凡品 DF001–015／88–11,888 金幣；靈品 DF016–025／13,888–25,888；仙品 DF026–035／28,888–45,888；神品 DF036–050／48,888–88,888。新增 32 件精確定價依 `linlangSeriesRules.ts`，是在核定區間內的遞增配置，品階不交疊。
- 普通陳設位 1–5 實際上架時，每件對生長速度、收成及販售各加凡品 0.5%、靈品 1%、仙品 2%、神品 4%；加法合計各至多 20%。限定第六位保持原規則。候選規則暫將同 SKU 加成視為一次（避免重複低價陳設刷加成），尚未接線。
- 既有累積積分按實付商品基準原價區段計算；全套單次購入共 1,658,400 金幣，85,881 積分。
- 本分支提供獨立規則、測試與五系列圖鑑導覽，不改商品購買開關、正式站、資料庫或既有運行邏輯，不宣稱已開放 32 件商品。
- 正式 API 部署 `dpl_4g81ShYviEPA1A6CqNw7EhAX85cu` 的發布檔 `backend/0051-api-candidate-dist.tar.gz` SHA1 `36f85eb6997a0fb779300cc0bf7f01d9255b12e5`（與 Vercel 檔案 UID 一致）。尚需小威交接可重建此實際運行版本的完整 API 原始碼，再依最新正式來源接上交易、收藏、陳設及加成，並做 RLS/權限、原子交易、回歸及畫面驗收。不得以此舊基線覆蓋已發布 API，也不得重建或遷移正式資料庫。

## Server-side purchase candidate
`artifacts/api-server/src/lib/farm-v2-linlang-purchase.ts` supplies a pure, server-side purchase planner for all 50 catalogue IDs. Call only from the authenticated, idempotent wallet transaction after locking and reading the persisted warehouse. The planner returns `state`, gross `cost`, existing first-discovery `reward` (30 coins, not the collection score) and `referenceId`. The actual transaction must reject insufficient funds, reserve/settle cost and award atomically, preserve request-id replay behaviour, and persist the new validated state only after success. Collection score is derived separately from valid permanent receipts; it is not a wallet grant. Previously released items retain their repeatability; the candidate makes new items single-owned until integration acceptance. Do not replace the deployed planner or drop its placement modes, limited-slot handling, or other command branches. No new DB schema is required by this pure planner.

Optional deployed-artifact parity check (the exact external 0051 tarball is required; script checks both hashes before extracting the pure planner):
`node --import ./scripts/node_modules/tsx/dist/loader.mjs scripts/farm-v2-linlang-deployed-parity.mjs /path/to/0051-api-candidate-dist.tar.gz`
121 checks pass (103 deployed-behaviour checks + 18 purchase parity checks). Regression: 791 Vitest + 53 Node passed; 87 existing skips. No database or network calls in the parity script.

## 2026-12-16 integration candidate
- `farm-v2-linlang-display.ts` implements pure buy/place/mode plans for the expanded approved catalogue. Both deployed 0051 display branches retain their own existing slot gates; ordinary slot six is always forbidden, and the existing limited-slot command stays with the deployed authoritative implementation. Auto ordering uses existing collection points and tie-breaking. The pure reconciliation helper must be called from the verified API's pot/display mutation path before persisting an updated warehouse.
- `verifiedLinlangDisplayBonus` calculates only persisted ordinary placements, valid permanent receipts, currently unlocked slots and unique SKUs. A stale auto-mode value cannot award an unplaced item's bonus. It returns three percentage values, **not** grants or wallet mutations. The verified production field-growth, harvest and sale composition paths still need to consume the authoritative result, without double-counting existing buffs.
- `farm-v2-linlang-rank-proof.ts` extends the deployed first-purchase proof to all 50 catalogue IDs and uses the approved gross-price score. Wire it into the existing authenticated idempotent journal and collection rank settlement; do not substitute a local award or bypass the existing required-gross-coins guard.
- Gallery purchase, owned artwork, treasure bag, cave selection and workshop display accept the expanded catalogue only when the verified integration supplies the explicit capability. New owned artwork additionally requires a positive persisted collection receipt. Without this capability the prior 18 items and original behavior remain unchanged. No public entry point supplies the capability yet.
- The exact currently deployed source is still required. Do not replace the entire API with this older source snapshot or wire test database procedures to production.
