# 任務統計交接（給小威）

本文件說明 farm V2 這批新增的任務事件帳本，以及需要 rewards 線套用的三件事。

## 要套用的檔案

| 檔案 | 作用 |
|---|---|
| `lib/db/migrations/0020_farm_v2_task_events.sql` | 事件帳本 `farm_v2_task_events`、寫入／查詢／補登函式 |
| `lib/db/patches/20261215_recurring_tasks_from_task_events.sql` | `recurring_tasks` 可讀的日／週進度函式（**未自動套用**） |
| `lib/db/migrations/0021_farm_v2_mail.sql` | 站內信信件表與讀取／領取函式 |

## 事件從哪裡來（已接線）

| 任務 | 入口 | 事件 |
|---|---|---|
| 每日播種 | `POST /farm/v2/lands/:id/sow` | `sow` |
| 每日收成 | `POST /farm/v2/lands/:id/harvest` | `harvest` |
| 快速播種／收成／快速收播／智慧收播 | `POST /farm/v2/quick-actions` | 依回傳 `sown[]`、`harvested[]` 逐塊記 `sow`／`harvest` |
| 每週拜訪 | `GET /farm/v2/friends/:targetId/cave` | `visit` |
| 每週借用／相助 | `POST /farm/v2/friends/:targetId/actions` | `borrow`／`assist` |
| 每週餵食 | `POST /farm/v2/workshop`（`feedPet`） | `feed` |
| 每週合成 | `POST /farm/v2/workshop`（`synthesize`） | `synthesize` |
| 每週符令 | `POST /farm/v2/consumables/use` | `talisman` |

專屬農夫（`POST /farm/v2/farmer/:landId`）只切換開關，真正播收在 worker，**不在請求路徑**，需在 worker 補呼叫（見下）。

## 四項提醒的處理方式

### 1. 成功交易的任務事件不得永久遺失

- 事件在農場交易成功後、同一支請求內寫入；寫入與否會回在回應的 `taskEvent.status`（`counted`／`skipped`／`unavailable`），不會靜默吞掉。
- 若寫入失敗（`unavailable`），客戶端以**同一 requestId** 重送時，農場交易本身冪等回原結果，事件會重新寫入，即為補登。
- 另有 `farm_v2_task_events_backfill(jsonb)`：worker 或補償流程可用自己的交易紀錄重放，重複的列自動略過。範例：
  ```sql
  select farm_v2_task_events_backfill($1::jsonb);
  -- [{"userId":"…","requestId":"…","action":"sow","landId":3,"occurredAt":"2026-12-15T04:00:00Z"}]
  ```

### 2. 新舊統計來源不得重複累計

`farm_v2_task_events` 對八種動作都是完整來源。`recurring_tasks` 每個動作**只能選一個來源**：
- 全面改用事件帳本 → 移除原本對 sow／harvest 的自行計數；
- 或保留原本來源 → 該動作就不要讀事件帳本。
兩邊同時數會雙倍。

### 3. 重置時間沿用既有核定規則

- 農場日與週都在 **05:00（Asia/Taipei）** 換日，週起點為週一 05:00，與任務看板「MM/DD 05:00－MM/DD 05:00」一致。
- `periodBounds()` 與補丁 SQL 都已照此實作；不要退回午夜換日。

### 4. 每週六項任務各有事件來源

visit／borrow／feed／talisman／synthesize／assist 六項都已在對應路由寫入事件，不依賴播種與收成事件。

### 5. 既有獎勵與領取紀錄

未變更 `farm_v2_rewards` 任何資料表、`POST /farm/v2/tasks/claim` 或獎勵清單；事件帳本只新增列，不動既有領取紀錄。

## 站內信（0021）

- `farm_v2_mail_list(user)`、`farm_v2_mail_read(user,letter)`、`farm_v2_mail_claim(user,letter,request)`、`farm_v2_mail_enqueue(...)`。
- 領取在單一函式交易內完成：advisory lock → 檢查是否已領 → 逐件 `farm_v2_warehouse.grant_item` → 寫入收據；任何一件失敗整筆回滾並回 `grant_failed`。
- 倉庫函式不存在時 fail-closed 回 `warehouse_unavailable`，不會先標記已領。
- 要讓混沌種子、榜單獎勵改走站內信，請在獎勵產生處呼叫 `farm_v2_mail_enqueue`，不要再送到宿主信箱。
