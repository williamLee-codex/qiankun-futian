# 原生天工仙境建隊交易：隔離驗收紀錄

- 基準：Farm `c60d1f75623065b36f7e00106d0fc2cddb7859a8`
- 本機修正版與測試：`09399dd87f775531bc1b51d4ca25a9904d0b9418`（含 `820f4a0c` 原生 HTTP 復原及 `cfc3a66b` 停用舊 0012）
- 既有原生遷移來源：`a1c9a92bc10b704334f4197ad07c22fb1b8ca4c4`
- 執行：2026-12-21 台北時間，Windows 本機隔離 PostgreSQL 18.4／127.0.0.1，使用獨立測試資料庫與合成帳號；未連正式資料庫。

## 為何停用舊 0012

1. 在既有法則資料結構安裝原版，首次建隊執行 PostgreSQL SQLSTATE `23502`，缺少必要欄位 `week_runs.scenes`，未留下隊伍。
2. **對照組，非原版結構**：只在隔離庫補 scenes 預設值後，兩個新 request ID 對同一已存在的隊伍各扣一次。測試錢包由 300 降為 124，兩筆交易編號不同，回傳第 7 席而非隊長第 1 席。
3. 修正版以 `TERRACE_0012_RETIRED_USE_CANONICAL_TEAM_AUTHORITY` 拒絕安裝舊版，不新增扣款來源。改走原生 `create_ordinary_team_v1`／`join_direct_friend_team_v1`，共用 `team_weeks_v1`、`team_seats_v1`、`team_admission_receipts_v1`。

## 已驗證

| 案例 | 實際觀察 |
|---|---|
| 首次建隊 | 300 → 212 福田金幣，帳本一筆 88 金幣扣款；隊長入第 1 席；664 格及 664 組座標各一次。 |
| 相同 request ID | 回傳原隊伍與相同回執結果，沒有第二筆帳本。 |
| 不同 request ID | 同一帳號同週重建回 `already_created`，錢包仍 212。 |
| 好友加入 | 無有效好友時拒絕；建立測試雙向關係後，同一隊入第 2 席、未扣款。 |
| 餘額不足 | 87 金幣不足時拒絕，沒有新增隊伍、席位、入隊回執或帳本。 |
| 扣款後失敗 | 在原生購買回執寫入前注入錯誤；錢包、扣款、隊伍、隊名、席位與入隊紀錄全部復原。 |
| 兩條 PostgreSQL 連線 | 第二條連線由 `pg_blocking_pids` 證實等待第一條；第一筆提交後，第二筆回同隊且餘額只扣 88。 |
| 每週三隊 | 三個實際好友入隊後，第四次建隊與第四次好友入隊都拒絕，未改帳本或席位。 |
| 權限 | 關閉時拒絕、無正確授權嘗試編號拒絕，匿名角色無執行權；好友核驗函式的原生指紋保留。 |

本機通過訊息：

```text
NATIVE_TEAM_PASS: 88 balance, captain 1, 664 tiles, friend seat 2 in same team, exact replay, other request no charge, insufficient, post-debit fault rollback, two sessions, 3-team limit, actual auth guard. Native random NOT implemented or asserted.
```

驗收程式：[verify-canonical-team-native.mjs](./verify-canonical-team-native.mjs)。程式只接受固定的 SCRAM loopback 測試伺服器、確認 PostgreSQL 版本／位址／連線埠，再建立全新測試庫；不要指向共享或正式伺服器。以安裝 `pg` 的既有工作環境提供 `TERRACE_QA_DEPS`，`TERRACE_QA_ROOT` 指向本候選 checkout，加上只在程序內使用的本機 `PGPASSWORD`；以 `FARM_TERRACE_NATIVE_PROOF=new-scram-loopback-only` 明示測試範圍。

## 未開放範圍

原生建隊及好友加入的本機 HTTP 契約已驗證；未執行正式 HTTP 或玩家端驗收。隊名審核及前端建隊由 OH 接續；隨機配隊與自動開荒不是本次通過項目。所有正式功能開關及正式資料庫保持不變，未部署。
