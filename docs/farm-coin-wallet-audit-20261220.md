# 福田金幣入帳盤點（2026-12-20）

掃描範圍：`lib/db/migrations/*.sql`、`artifacts/api-server/docs/sql/**/*.sql`。
判定方式：找出所有 `public.core_wallet_apply_transaction(...)`，再以幣別是否為 `'coin'` 分類。

## 一、目前把金幣寫進中央錢包的位置

| # | 檔案:行 | 函式 |
|---|---|---|
| 1 | 0006_farm_v2_coin_compensation.sql:96 | `public.farm_v2_post_coin_compensation` |
| 2 | 0010_farm_v2_compensation_takeover.sql:100 | `public.farm_v2_post_coin_compensation` |
| 3 | 0014_farm_v2_production_incremental.sql:1997 | `public.farm_v2_post_coin_compensation` |
| 4 | 0014_farm_v2_production_incremental.sql:200 | `public.farm_v2_signin_claim_coin_day` |
| 5 | 0014_farm_v2_production_incremental.sql:991 | `public.farm_v2_signin_claim_perfect` |
| 6 | 0014_farm_v2_production_incremental.sql:409 | `public.farm_v2_signin_makeup_coin_day` |
| 7 | farm-v2-daily-activity-install.sql:126 | `public.farm_v2_activity_credit_coins` |
| 8 | farm-v2-recurring-tasks-install.sql:151 | `farm_v2_rewards.recurring_tasks` |
| 9 | farm-v2-signin-claim-coin-day.sql:29 | `public.farm_v2_signin_claim_coin_day` |
| 10 | farm-v2-signin-isolated-install.sql:146 | `public.farm_v2_signin_claim_coin_day` |
| 11 | farm-v2-signin-isolated-install.sql:937 | `public.farm_v2_signin_claim_perfect` |
| 12 | farm-v2-signin-isolated-install.sql:355 | `public.farm_v2_signin_makeup_coin_day` |
| 13 | farm-v2-signin-makeup-coin.sql:39 | `public.farm_v2_signin_makeup_coin_day` |
| 14 | farm-v2-signin-perfect-attendance.sql:55 | `public.farm_v2_signin_claim_perfect` |
| 15 | farm-v2-signin-perfect-natural-days.rollback.sql:43 | `public.farm_v2_signin_claim_perfect` |
| 16 | farm-v2-signin-perfect-natural-days.sql:43 | `public.farm_v2_signin_claim_perfect` |
| 17 | farm-v2-signin-production-install.sql:162 | `public.farm_v2_signin_claim_coin_day` |
| 18 | farm-v2-signin-production-install.sql:953 | `public.farm_v2_signin_claim_perfect` |
| 19 | farm-v2-signin-production-install.sql:371 | `public.farm_v2_signin_makeup_coin_day` |
| 20 | farm-v2-signin-v21-grants.rollback.sql:32 | `public.farm_v2_signin_claim_coin_day` |
| 21 | farm-v2-signin-v21-grants.rollback.sql:223 | `public.farm_v2_signin_claim_perfect` |
| 22 | farm-v2-signin-v21-grants.rollback.sql:324 | `public.farm_v2_signin_makeup_coin_day` |
| 23 | farm-v2-signin-v21-grants.sql:36 | `public.farm_v2_signin_claim_coin_day` |
| 24 | farm-v2-signin-v21-grants.sql:253 | `public.farm_v2_signin_claim_perfect` |
| 25 | farm-v2-signin-v21-grants.sql:368 | `public.farm_v2_signin_makeup_coin_day` |

另外三個以變數幣別呼叫、需逐案判讀的位置（可能含金幣）：

| # | 檔案:行 | 函式 | 說明 |
|---|---|---|---|
| 9 | 0013:100 | 作物獎勵（label only） | `p_currency` 變數；作物販售應為福田 |
| 10 | 0014:2308 | 通用獎勵發放 | `p_currency` 變數；站內信／活動入口 |
| 11 | 0014:2360 | 沖銷（reversal） | 依原幣別反向，需與 9/10 同步 |

## 二、結構性阻礙（為何不能一次全改）

`farm_v2_signin_days.reward_transaction_id` 與補簽、全勤紀錄都以外鍵指向
`public.core_wallet_ledger(id)`。把簽到金幣改入福田錢包後，該欄位必須改指向
`farm_v2_bank.ledger(id)`，屬於已結案功能的 schema 變更，需要獨立核准與資料搬移。
補償（0006/0010/0014）同樣以中央交易 id 作為收據。

## 三、盤點查詢（修正前先跑，唯讀）

```sql
-- 福田來源卻進中央錢包的金幣列
select reason, count(*) as rows, sum(amount) as coins
from public.core_wallet_ledger
where currency='coin' and direction='credit'
  and (reason like 'farm_v2_signin%'
    or reason like 'farm_v2_activity%'
    or reason like 'farm_v2_compensation%'
    or reason like 'farm_v2_crop%'
    or reason like 'farm_v2_reward%')
group by reason order by coins desc;

-- 是否已有沖銷，避免重複修正
select l.id, l.reason, l.amount, l.idempotency_key,
       exists(select 1 from public.core_wallet_ledger r where r.reversal_of=l.id) as reversed
from public.core_wallet_ledger l
where l.currency='coin' and l.direction='credit'
  and l.reason like 'farm_v2%'
order by l.created_at;
```

## 四、修正程序（總量不變、不重複發獎）

1. 對每一筆錯誤入帳建立沖銷：`direction='debit'`、`reason='farm_v2_coin_reclass_reversal'`、
   `reversal_of=<原 id>`、冪等鍵 `farm-v2:reclass:<原 id>`。
2. 同金額入福田：`farm_v2_bank.post_coin(user, 'reclass:'||<原 id>, amount, 'credit',
   'farm_reward_reclass', <原 idempotency_key>)`。
3. 兩步必須在同一個 transaction，且先檢查 `reversal_of` 不存在。
4. 修正後重跑第三節查詢，`reversed=false` 的筆數必須為 0。

## 五、現況

- 規則文件：`docs/farm-coin-wallet-isolation-spec.md`
- 防線測試：`artifacts/api-server/src/lib/farm-coin-wallet-isolation.test.ts`（新增違規即失敗）
- 尚未轉換：上表 #2–#8 與 #9–#11，需依第二節的 schema 決策分批處理。

## 六、金幣轉換卡住（10 金幣）的根因與修復

### 根因（程式碼可證）

`farm_v2_bank.transfer` 只在 `core_wallet_apply_transaction` 回 `created` 時才寫福田帳：

```sql
receipt:=public.core_wallet_apply_transaction(...);
IF receipt->>'result_status' IS DISTINCT FROM 'created'
THEN RAISE EXCEPTION 'FARM_TRANSFER_RECONCILIATION_REQUIRED'; END IF;  -- 福田帳在這之後才寫
```

中央那筆以 `farm-v2-transfer:<request>` 冪等。第一次請求若在「中央已扣、福田未入」之間中斷
（連線逾時、函式逾時、交易被切斷），第二次重送時中央回 `duplicate` → 函式直接 RAISE，
本地帳本永遠沒有列 → 介面鎖死，每次重試都失敗。這就是 10 金幣卡住的成因：
**中央已扣、福田未入、無本地收據、無法自動恢復**。

### 修復（候選 migration 0007）

| 需求 | 做法 |
|---|---|
| 中央→福田、福田→中央兩方向 | `transfer` 接受 `created` 與 `duplicate` 兩種結果，兩方向共用同一套判定 |
| 扣款與入帳原子性 | 先寫 `transfer_intents`（pending）→ 呼叫中央（冪等鍵）→ 先插入福田帳本列（唯一鍵）→ 再更新餘額；任一步失敗整筆回滾 |
| 逾時／斷線／重送 | `duplicate` 不再視為失敗，改為「認領」中央既有交易並補寫福田側，只補一次 |
| 未確認交易自動恢復 | `farm_v2_bank.transfer_status(user,request)` → `pending`／`recoverable`／`settled`／`failed`；`farm_v2_bank.settle_transfer(user,request)` 冪等補帳 |
| 解除介面鎖定 | 由 `transfer_status` 回傳的 `locked` 與兩邊餘額決定；不提供強制解鎖、不清前端紀錄 |
| 不得遺失金幣 | 斷言「中央 + 福田 = 常數」；重送與恢復各只入帳一次 |

### 本次 10 金幣交易的判定方式（唯讀，不重試）

```sql
-- 中央側：這筆是否已經扣款
select id, direction, amount, reason, reference, idempotency_key, created_at
from public.core_wallet_ledger
where idempotency_key like 'farm-v2-transfer:%' and owner_id = '<owner>'
order by created_at desc limit 5;

-- 福田側：是否有對應收據與 intent
select request_key, amount, direction, reason, central_transaction_id
from farm_v2_bank.ledger where user_id='<owner>' order by created_at desc limit 5;
select request_key, status, core_transaction_id, detail
from farm_v2_bank.transfer_intents where user_id='<owner>' order by created_at desc limit 5;
```

- 中央有列、福田無列、intent 不存在（舊版沒有 intent）→ 屬上述根因，套用 0007 後以
  `settle_transfer(owner, '<原 request>')` 補入福田，金額與中央那筆一致，不重複扣款。
- 中央無列 → 交易從未成立，玩家金幣未動，介面可直接解鎖重試。

### 驗收

`qa/farm-coin-isolation/verify.sh`（本機 PostgreSQL 17，loopback）：
中央→福田 10、重送不重複、福田→中央 4、餘額不足不動帳、斷線後 `recoverable` → 補帳一次、
恢復冪等、未知請求不鎖定、`中央 + 福田` 守恆 → `FARM_COIN_ISOLATION_ALL_OK`。

## 七、25 個函式的分類查核

| 函式 | 檔案 | 判定 |
|---|---|---|
| `public.farm_v2_post_coin_compensation` | 0006_farm_v2_coin_compensation.sql | 已支援：呼叫端傳 p_wallet_scope=farm |
| `public.farm_v2_post_coin_compensation` | 0010_farm_v2_compensation_takeover.sql | 已支援：呼叫端傳 p_wallet_scope=farm |
| `public.farm_v2_post_coin_compensation` | 0014_farm_v2_production_incremental.sql | 已支援：呼叫端傳 p_wallet_scope=farm |
| `public.farm_v2_signin_claim_coin_day` | 0014_farm_v2_production_incremental.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | 0014_farm_v2_production_incremental.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_makeup_coin_day` | 0014_farm_v2_production_incremental.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `farm_v2_rewards.recurring_tasks` | farm-v2-recurring-tasks-install.sql | 待改：每週任務（farm_v2_rewards.recurring_tasks） |
| `public.farm_v2_signin_claim_coin_day` | farm-v2-signin-claim-coin-day.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_coin_day` | farm-v2-signin-isolated-install.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-isolated-install.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_makeup_coin_day` | farm-v2-signin-isolated-install.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_makeup_coin_day` | farm-v2-signin-makeup-coin.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-perfect-attendance.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-perfect-natural-days.rollback.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-perfect-natural-days.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_coin_day` | farm-v2-signin-production-install.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-production-install.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_makeup_coin_day` | farm-v2-signin-production-install.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_coin_day` | farm-v2-signin-v21-grants.rollback.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-v21-grants.rollback.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_makeup_coin_day` | farm-v2-signin-v21-grants.rollback.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_coin_day` | farm-v2-signin-v21-grants.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_claim_perfect` | farm-v2-signin-v21-grants.sql | 已改（0008）：金幣入福田，水晶留中央 |
| `public.farm_v2_signin_makeup_coin_day` | farm-v2-signin-v21-grants.sql | 已改（0008）：金幣入福田，水晶留中央 |

### 判定原則

- **合法中央**：`farm_v2_bank.transfer` 內部的金幣移動（金幣轉換），以及所有 `crystal` 呼叫（水晶機制不改）。
- **已改**：0006（每日／每週任務）、0008（簽到／補簽／全勤）。
- **已支援**：補償函式本來就有 `p_wallet_scope='farm'` 分支，只需呼叫端傳 `farm`。
- **待改**：每週任務（`farm_v2_rewards.recurring_tasks`）、作物販售（0013）、通用獎勵發放（0014:2308）、沖銷（0014:2360）。這些需要先確認各自的上游入口是否共用中央站內信，再逐案改道。

### 歷史修正

`docs/sql/candidates/tools/farm_coin_reclass.sql`：預設 dry run（只列清單、固定 ROLLBACK），
必須人工覆核後以 `SET LOCAL farm_v2.reclass_apply='yes'` 才會沖銷中央並補入福田；
已沖銷或已補入的列自動跳過，總量不變。本檔未在正式庫執行。
