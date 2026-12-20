# 建隊加入交易驗收紀錄（隔離 PostgreSQL 17）

日期：2026-12-20　分支：`integrate/farm-v2-unified-20261217`　基準：`90aeb4dc`

## 執行方式

```bash
bash qa/terrace-664-server/full/native/handoff/tian-gong-team-join-20261220/verify.sh
```

腳本在 loopback 上起一個用完即刪的 `postgres:17-alpine` 容器，依序套用
`terrace-progression.sql` → `terrace-law.sql` → 本次 `install.sql`，再跑 `proof.sql` 與併發／回滾／權限案例。
未連線任何共用或正式資料庫，也未使用正式金鑰。

## 交易契約

```
POST /farm/v2/terrace/team/join
body  : { "requestId": "<header 相同值>", "scope": { "teamId": "<uuid>", "week": "YYYY-MM-DD(週一)" } }
header: x-request-id: <同 body.requestId>
200   : { "status": "ok"|"already_joined"|"weekly_closed"|"weekly_team_limit"|"team_full"|"general_seats_full"|"unknown_team_week"|"unconfirmed", "seat": 1..55|null, "notice": "" }
400   : 形狀／星期／uuid／header 不符
403   : 非 Farm 啟動身分
404   : 通道未開
405   : 非 POST
503   : 權威缺失或結果不確定
```

`status` 為 `ok` 時 `seat` 必為整數，其餘狀態 `seat` 必為 `null`；回覆不含 request id、隊伍 id、錢包或任何他人資料。

## 驗收結果

| # | 項目 | 案例 | 結果 |
| --- | --- | --- | --- |
| 1 | 隔離 guard | 未設 `farm_v2.terrace_isolated` 直接 install | 拒絕：`TERRACE_TEAM_JOIN_SYNTHETIC_ONLY` |
| 2 | 最小權限 | `anon` / `authenticated` 執行交易函式 | 拒絕（schema 權限不足） |
| 3 | 最小權限 | `anon` / `authenticated` 讀 `team_join_receipts` | 拒絕 |
| 4 | 最小權限 | 交易以 schema owner（API pool 角色）執行，RLS 維持開啟、未加任何 client policy | 通過 |
| 5 | 首次入隊 | 空隊伍第一名玩家 | `ok`，席位 7 |
| 6 | 防重送 | 同一 request id 重送 | 同席位 7；成員 1 筆、收據 1 筆 |
| 7 | 防重送 | 同一 request id 換隊伍重送 | `unconfirmed`；不新增成員、不換席位 |
| 8 | 席位遞補 | 第二名玩家 | `ok`，席位 8 |
| 9 | 重複入隊 | 同週新 request id | `already_joined`，`seat=null` |
| 10 | 每週上限 | 同玩家第 4 支隊伍 | `weekly_team_limit`，未取得席位 |
| 11 | 未知隊伍週 | 隨機 team uuid | `unknown_team_week` |
| 12 | 週一關閉窗 | 週一 06:00（台北） | `weekly_closed`，未入隊 |
| 13 | 輸入驗證 | request id 含空白 | `invalid_input`，不寫收據 |
| 14 | 滿編 | 50 名成員的隊伍 | `team_full`，未取得席位 |
| 15 | 席位規則 | `general_seats_full` | 由 `team_full` 先回答（49 一般席＋隊長已達 50 人上限），已記錄為既有順序，未改動 |
| 16 | 異常回滾 | 對 `members` 觸發器強制拋錯 | 交易中止；成員 0、收據 0 |
| 17 | 顯式回滾 | `BEGIN … ROLLBACK` | 成員／席位／收據皆 0，證明交易不會自行提交 |
| 18 | 併發（同 id） | 兩連線同時送同一 request id | 兩邊同席位（9），成員 1、收據 1 |
| 19 | 併發（不同 id） | 兩連線同玩家不同 request id | 一邊 `ok`、一邊 `already_joined`；成員 1、席位 1、收據 2 |
| 20 | HTTP adapter | 畫面週次落後（`2026-12-07`） | `unconfirmed`，不寫入 |
| 21 | HTTP adapter | 週次相符（`2026-12-14`） | `ok` |

## HTTP 層驗收（真實 socket）

`farm-v2-terrace-team-join-http.test.ts` 在 loopback 上起 express，掛上同一支 `mountFarmTerraceTeamJoin`：

| 案例 | 結果 |
| --- | --- |
| 正常 POST（header 與 body 同 id） | 200，`Cache-Control: private, no-store`，收據只有 status/seat/notice |
| 無啟動身分 | 403 |
| body 與 header 的 request id 不同 | 400 |
| GET | 405 且 `Allow: POST` |
| 部署旗標關閉 | 404 |

輸出結尾固定為 `TERRACE_TEAM_JOIN_VERIFY_OK`；任一斷言失敗會拋
`TERRACE_TEAM_JOIN_PROOF_FAILED: <label>` 並以非零碼結束，不會留下「看似通過」的部分結果。

## 未涵蓋範圍（誠實標註）

- 未連正式 Neon／Supabase、未動主站登入、未動 `登峰成就`、`仙緣閣`。
- `law_join_at` 的每日結算、印記收據、發獎與排名沒有改動，也沒有重跑其已結案測試。
- 前端只接線到既有 `TerraceTransport.join`；畫面數值、13 場景、26 底圖、664 格與 44px 觸控皆未變更。
- 正式部署仍需小威先把 `install.sql` 轉成遷移（含 `team_join_receipts` 與函式）並設 `FARM_V2_TERRACE_TEAM_JOIN_ENABLED=1`；
  在那之前路由回 404，畫面顯示「尚未開啟入隊通道」。

## 附帶核對：仙果寶閣／仙緣珍藏（未改數值）

```bash
bash qa/terrace-664-server/full/native/handoff/tian-gong-shops-integration-20261220/verify.sh
```

| # | 案例 | 結果 |
| --- | --- | --- |
| 1 | 商店 install 在非隔離資料庫 | 拒絕：`TERRACE_SHOP_SYNTHETIC_ONLY` |
| 2 | 餘額只由已結算的基礎仙果收據推算 | 20000 朱果，符合種子 |
| 3 | 購買實體藏品 | `ok`，交付目錄藏品、訂單 1 筆、擁有 1 筆、朱果只扣一次 |
| 4 | 同一 request id 重送 | 回傳同一收據，訂單仍 1 筆、不再扣款 |
| 5 | 同一 request id 換 SKU | `request_conflict`，不產生第二筆訂單 |
| 6 | 已擁有的藏品再買 | `stock_unavailable`，不會重複發放 |
| 7 | 仙緣珍藏放置 | `ok`（`newly_acquired`），重送回同一收據、只 1 筆編輯 |
| 8 | 第 4 格 / 未擁有的藏品 | 拒絕 |
| 9 | 陳設仍為 3 格 | `display` 長度 3 |
| 10 | 24 筆目錄與 `terraceFruitCatalog.ts` 逐欄比對 | 完全一致（未修改任何核定數值） |

輸出結尾為 `TERRACE_SHOPS_VERIFY_OK`。
