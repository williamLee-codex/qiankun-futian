# 天工仙境：後端權威接線（第二階段）

基準：`integrate/farm-v2-unified-20261217` @ `d77f9500`。
本輪只做「把已核定的原生交易接到既有 HTTP 路由」，沒有改寫任何數值、表或前端。

## 一、路由 ↔ 交易對照

| 路由 | 交易（已核定的原生函式） | 防重送 | 本輪狀態 |
| --- | --- | --- | --- |
| `POST farm/v2/terrace/grid/tap`（`auto:false`） | `farm_v2_terrace.hit_at(team,actor,request,layer,slot,at)` | `hit_log(team,actor,request_id)` + 回傳首張收據 | 已接線、已驗收 |
| `POST farm/v2/terrace/grid/tap`（`auto:true`，`slot:null`） | 伺服器選靶（當前層第一個未清格）後同上 | 同上 | 已接線、已驗收 |
| 自動開荒（排程，非玩家路由） | `farm_v2_terrace.auto_hit_run_at(team,actor,day,plan,at)`：需 entitlement + opt-in，每日一次，計畫不符回 `plan_conflict` | `auto_hit_runs` 主鍵 | 交易已存在並有原廠驗收；本輪未新增排程呼叫端 |
| `POST farm/v2/terrace/grid/talisman` | `farm_v2_terrace.tian_mark_activate_at(actor,request,team,id,week,at)` | `tian_mark_effects(actor,activation_id)` | 已接線、已驗收 |
| `POST farm/v2/terrace/grid/talisman/damage` | `farm_v2_terrace.tian_damage_use_at(actor,key,team,id,week,layer,slot,at)` | `tian_gong_usage` + `tian_damage_history` | 已接線、已驗收 |
| 天道事件 | `farm_v2_terrace.event_interact_at(team,actor,request,ambient,at)`（擲骰、每日 3 次、跨隊 9 次） | `event_interactions(team,actor,request_id)` | 交易已驗收；**獎勵發放未接**（見三） |
| `POST farm/v2/terrace/grid/gonggong` | `farm_v2_terrace.gonggong_commit_at(...)`（候選 migration，未部署） | `gonggong_commits(actor,request_id)` | 契約已驗收；**部署前維持關閉** |
| 勳章獻勳 | `public.farm_v2_merit_donate(user,request,coins,at)` | `farm_v2_merit_donations(user,request_id)` + 銀行帳本 | 先前已接線（`FARM_V2_MERIT_DONATION_ENABLED`），本輪稽核確認 |
| 勳章立山 | `public.farm_v2_merit_record_mountain(user,species,at)` | 每人每 species 唯一 | 同上 |

## 二、本輪新增／修改

- `artifacts/api-server/src/routes/farm-v2-terrace-grid-authority.ts`：把上述原生交易的收據投影成前端契約（`status/slot/kind/damage/barrier_left/cleared/marks/quota/event`）。**不推導傷害、印記或額度**；只讀回寫入後的屏障值。
- `farm-v2.ts`：`mountFarmTerraceGridWrites(router, createTerraceGridAuthority(...))`。路由層仍負責身分、body/header request id 一致、env 旗標；權威缺失時仍是 503。
- `farm-v2-terrace-grid-authority.test.ts`：6 項投影／選靶測試。
- `docs/sql/candidates/0001_farm_v2_terrace_team_join.candidate.sql`：由 `tian-gong-team-join-20261220/install.sql` 整理，交易本體一字未改；守衛由「隔離旗標」改為「前置條件斷言」（`law_join_at` 必須存在、收據表必須不存在、隔離資料庫上拒絕安裝），因此不可能半套安裝。
- `docs/sql/candidates/0002_farm_v2_terrace_gonggong_commit.candidate.sql`：共工結算交易（見三）。
- `qa/.../tian-gong-http-authority-20261220/`：`contract.sql`（11 條斷言）、`gonggong.sql`（6 條斷言）、`verify.sh`（Docker PG17，依 `verify-full.sh` 順序安裝核定鏈）。

## 三、明確未完成（不假裝完成）

1. **天道事件獎勵發放**：`event_apply_at` 只回 `tier`（`none/initial/resonance/manifest/descent`），不發獎。獎勵文字在 `TERRACE_EVENT_ART`（4 層 × 6 個 sprite），`ambient-0X` 對應 sprite 序號，因此 `(tier, ambient)` 可完全決定獎勵標籤；但把 24 條標籤接到既有 grant（`base_fruit_grants`／`law_seat_day.marks`／`tian_damage_apply_locked`）屬於新交易，需核定後再寫。目前 tap 收據的 `event` 一律 `null`，不顯示未入帳的事件。
2. **共工神石**：結算交易已寫成候選 migration 並以固定 fixture provider 驗收（開關、重送、屏障只扣一次、未滿十二層拒絕、每日限額、回滾）。上線還缺兩件已核定的輸入：`resolve_gonggong_commit_authority_v1` 正式 provider 與屏障初始值來源。兩者未部署前 `gonggong_commit_at` 不存在 → 路由 503。
3. **自動開荒排程呼叫端**：`auto_hit_run_at` 是排程交易（entitlement/opt-in/每日一次），玩家按鈕走的是單次選靶敲擊。排程器屬營運端，本輪未新增 cron。

## 四、驗收結果

```
== guard: the shop refuses a non-isolated database
== approved chain installed
== 敲擊 / 靈符 / 天道事件 contract
== concurrency: one request id from two connections settles once
== 共工神石: closed without the commit candidate, then proven with it
TERRACE_AUTHORITY_ALL_OK
```

- 敲擊：首次結算、同 id 重送回原收據且只寫一列、同 id 換格為 `request_conflict`、錯層／未知格拒絕、第四擊 `daily_limit`、非成員拒絕。
- 靈符：啟動冪等、重啟回 `active`、破岩符無岩石回 `rock_required`、震山符回 targets 且重送回原收據。
- 天道事件：擲骰冪等、tier 只會是核定值、第四次要 `daily_limit`。
- 併發：兩個連線同時送同一 request id → 回應相同、`hit_log` 只有一列。
- 回滾：交易內拋錯 → `hit_log` 與屏障都沒有殘留。
- 共工：無 provider → `authority_unavailable`；有 provider → 屏障 300→164 且重送不再扣；未滿十二層 → `not_open`；無屏障列 → `barrier_unavailable`；當日三擊用完 → `daily_limit`。

## 五、10% 進度紀錄

| 進度 | 實際成果 |
| --- | --- |
| 10% | 權威模組骨架 + 路由接線（身分/形狀/env 仍由路由擁有） |
| 20% | 敲擊交易契約（6 條斷言） |
| 30% | 天工靈符啟動與傷害交易（4 條斷言） |
| 40% | 天道事件擲骰交易（3 條斷言） |
| 50% | 自動開荒選靶 + 單元測試 |
| 60% | 共工結算候選 migration + 6 條斷言 |
| 70% | 併發（雙連線同 id）與回滾驗收 |
| 80% | 勳章獻勳／立山接線稽核（既有實作，未改） |
| 90% | 建隊加入 install.sql → 正式候選 migration |
| 100% | 單元測試 6 項、文件、統一分支提交 |
