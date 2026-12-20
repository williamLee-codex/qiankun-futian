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


---

# 第二階段（接續 fdb52a9e）

## 1. 天道事件獎勵入帳

- 交易：`farm_v2_terrace.event_grant_at(team,actor,request,ambient,at)`。先走已核定的 `event_apply_at` 擲骰（品階機率 `event_tier_for_ticket`：70/16/8/4/2），再依品階入帳。
- 獎勵：只有 `天道賜恩`，即觸發者造化果 ×5。`none` 不入帳；**不發印記、不破障、不發全隊獎勵**（斷言：`law_seat_day.marks` 與 `week_runs.effective_progress` 皆不變）。
- 防重送：`event_grants(actor_id, request_id)` 主鍵；重送回第一張收據，不再入帳。每日三次上限由 `event_interactions` 決定，超出回 `daily_limit` 且不入帳。
- 入帳位置：`event_grants.creation`，並在 `fruit_shop_balance_at` 加入第三個來源 `gifted`（同一算式，只多一個已核定來源），玩家在仙果寶閣看到的就是實際餘額。
- 回滾：交易內拋錯 → 無 grant 列、餘額不變（已斷言）。
- 前端：`FarmTerrace664.tsx` 既有 `outcome.event.label` 會顯示；adapter 由 `(tier, ambient index)` 產生 `manifest-03` 這類已核定 sprite code，`eventArtName` 驗證通過才輸出。

## 2. 共工神石正式 provider

- 屏障初始值：**142,860** = `TERRACE_TOTAL_BARRIER`（十二層 barrier 總和，`terrace664Spec.test.ts` 已鎖定）。`gonggong_commit_at` 首次結算時以 `INSERT ... ON CONFLICT DO NOTHING` 寫入，不再要求外部預先 seed。
- 傷害：`當日剩餘合格敲擊 × 天工之力`；天工之力 = `round(30 + extra × (0.8 + 0.4 × random()))`，`extra` 由領地（6 塊，後三塊需 100/300/600 晶石）、靈寵（尋星犬 1／辟邪狻猊 3／450 晶石 6／799 晶石 10）、好友（每人 0.5，上限 80）、農夫（999 晶石 15）組成——與 `power_from_authoritative` 同一公式、同一來源表。
- **QA 固定 136 已移除**：斷言改為「六塊領地中三塊免費 → 力量落在 34–38」，證明數值由領地表推導。
- 收據新增 `power`、`qualified_taps`，可直接稽核每次結算。
- 失敗即關閉：缺玩家列／領地不足 → `identity_unverified`；當日額度用完 → `daily_limit`。

## 3. 自動開荒排程

- 新增 `runAutoDaily(sql, {teamId, actorId, day, plan})`，呼叫既有 `auto_hit_run_at`；**沒有新增任何 timer 或 cron**。
- 既有機制負責呼叫一次；交易本身保證：同一天第二次執行回第一張收據（`auto_hit_runs` 主鍵）、跨日回 `stale_day`、計畫被改回 `plan_conflict`、額度用完 `remaining` 為 0 不再敲、需 entitlement + opt-in。
- 併發：與 `hit_at` 共用團隊列鎖，兩條連線同送只會結算一次。

## 4. Migration 安裝準備

| 檔案 | 前置相依 | 檢查方式 |
| --- | --- | --- |
| `0001_..._team_join.candidate.sql` | `law_seats`、`law_join_at`；`team_join_receipts` 不得存在；隔離庫拒絕 | `DO $guard$` 斷言，缺一即中止 |
| `0002_..._gonggong_commit.candidate.sql` | `clock_at`、`week_runs`、`obstacles`、`hit_log`；`gonggong_commits` 不得存在 | 同上 |
| `0003_..._event_grant.candidate.sql` | `event_apply_at`、`fruit_shop_balance_at`；`event_grants` 不得存在 | 同上 |
| `0004_..._gonggong_authority.candidate.sql` | `gonggong_commit_at`、`public.farm_v2_land`、`public.farm_v2_player_state`；provider 不得存在 | 同上 |

套用順序：0001 → 0002 → 0004 → 0003。全部仍放在 `docs/sql/candidates/`，不在 `lib/db/migrations/`，部署不會自動執行。

## 5. 驗收

```
== 敲擊 / 靈符 / 天道事件 contract
== concurrency: one request id from two connections settles once
== 共工神石: closed without the commit candidate, then proven with it
== 天道事件獎勵入帳 + 共工正式 provider
TERRACE_AUTHORITY_ALL_OK
```

第二階段新增斷言：事件入帳冪等、`none` 不入帳、每日上限、餘額只增 5×已入帳次數、印記與破障不變、回滾無殘留；共工屏障首寫 142,860、傷害 = 力量 × 合格敲擊、重送不重扣、額度用完關閉。

單元測試 9 項（新增事件收據顯示、`none` 不顯示、`runAutoDaily` 參數）。

## 6. 未完成

- `auto_hit_run_at` 需要 `auto_hit_entitlement` 與 `auto_hit_opt_in` 兩張合成 fixture 表；正式版尚未有付費權益與自願開啟的寫入端。排程入口已備，資料來源仍待核定。


---

# 第三階段（接續 d9a4894d）

## 1. 24 項天道事件逐項交易

`farm_v2_terrace.event_reward_catalog` 是核定表（tier × 1..6 = 24 列，含 name/label/kind/amount），`event_grant_at` 依表執行：

| 類型 | 事件數 | 入帳 |
| --- | --- | --- |
| none（天道降臨） | 1 | 不入帳 |
| 同心印記／天道賜印 | 6 | `event_grants.marks`（每位受益人一列） |
| 仙果（朱果／菩提／造化） | 7 | `event_grants.zhu/bodhi/creation`，計入仙果寶閣餘額 |
| 靈障衝擊／破障 | 4 | 以已核定 `T06` 來源走 `tian_damage_apply_locked`，隨機既有格 |
| 全隊仙果／全隊三果 | 5 | 每位有效成員一列 |
| 天道賜恩 | 1 | 觸發者造化果 ×5 |

- 只有 `descent-06` 發造化果 ×5；斷言 `count(kind='creation_self' AND amount=5)=1`。
- 防重：`event_grants` 唯一索引 `(source_actor, request_id)`；重送回第一張收據。
- 回滾：交易內拋錯 → 無列、餘額不變。
- 已知限制：`law_seat_day.marks` 有 `marks BETWEEN stamp_hits AND stamp_hits*5` 的核定約束，事件印記不能寫入座位帳，只能進事件帳本。榜單若要計入需另一條核定規則。

## 2. 品階機率與 1/6

品階沿用 `event_tier_for_ticket`（70/16/8/4/2），同品階索引 `1+floor(random()*6)`。以固定品階連擲 600 次斷言：六種事件全出現、每種 60–140 次。

## 3. 共工神石

- 屏障 142,860（`TERRACE_TOTAL_BARRIER`），首次結算寫入。
- 傷害 = 當日剩餘合格敲擊 × 天工之力；天工之力 = `30 + round(extra × (0.8+0.4×wave))`，`extra` 上限 106，來源：領地 1/2/3/5/8/12（後三塊需 100/300/600 晶石）、靈寵 1/3/6/10（尋星犬／辟邪狻猊／450／799）、好友 0.5×≤80、農夫 15（999 晶石）。與 `tianPower`／`rollTianPower` 一致。
- 收據帶 `power`、`qualified_taps`。

## 4. 自動開荒

- 正式表 `auto_hit_entitlement(actor_id, granted_at)`、`auto_hit_opt_in(team_id, actor_id, enabled)`（與既有交易讀取的形狀完全相同）。
- 玩家開關 `auto_hunt_set_opt_in_at`；`auto_hit_opt_in.actor_id` 有 FK 指向 `auto_hit_entitlement`，所以玩家無法自我授權——這點由斷言證明（FK 例外）。
- 狀態 `auto_hunt_status_at` → `{entitled, enabled, runs_today}`。
- 不新增付費門檻：資格列只由既有權益流程寫入。

## 5. 移除合成 fixture 依賴

正式交易只讀上述兩張表（名稱與形狀與既有相同），0005 在正式庫建立它們；隔離庫沿用既有同名表，因此正式交易不再依賴任何 QA 專屬物件。

## 6. 安裝前檢查

`verify.sh` 末端把 5 支候選 migration 各套用到一個**空資料庫**，必須全部被守衛拒絕（`exit 97` 否則）。安裝順序：0001 → 0002 → 0004 → 0005 → 0003。

## 7. 驗收

```
== 敲擊 / 靈符 / 天道事件 contract
== concurrency: one request id from two connections settles once
== 共工神石: closed without the commit candidate, then proven with it
== 天道事件獎勵入帳 + 共工正式 provider
== 自動開荒正式權益與 1/6 分布
== candidate preflight: every migration refuses an unprepared database
TERRACE_AUTHORITY_ALL_OK
```
