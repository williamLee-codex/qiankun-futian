# 福田金幣錢包隔離規範（V1，2026-12-20）

適用於乾坤福田（farm_v2）所有新增與既有金幣流程。與中央錢包、水晶機制無關的部分不受影響。

## 一、規則

1. 福田產出的金幣一律入 `farm_v2_bank.wallets`（福田獨立錢包）。
2. 福田內的金幣消費一律由 `farm_v2_bank.wallets` 扣除。
3. 下列來源全部歸福田：作物販售、每日／每週任務、30 日簽到／補簽／全勤、新手與首次購買獎勵、
   天道殿、登峰成就、功德殿境界獎勵、天工仙境與三榜獎勵、寶箱／活動／站內信、退款與補償。
4. 即使透過中央站內信領獎，也依獎勵來源入福田錢包（來源判定以獎勵標籤為準，不看領取入口）。
5. 福田錢包異常時**禁止**自動改用中央金幣錢包；一律回傳錯誤並保留原獎勵未發。
6. 唯一允許中央↔福田互轉的管道是玩家主動操作「金幣轉換」，即 `farm_v2_bank.transfer`。

## 二、唯一合法寫入點

```sql
farm_v2_bank.post_coin(p_user, p_request, p_amount, 'credit', p_reason, p_reference)
```

- `p_request` 是冪等鍵；同鍵重送回原收據，不會重複發獎。
- `p_reason` 必須在核定的來源清單內（見 migration `0018`），未知來源直接 `RAISE`，不做預設。
- 禁止直接 `UPDATE farm_v2_bank.wallets`；`farm_v2_bank.ledger` 有不可變 trigger。

## 三、禁止事項

- 任何福田獎勵不得呼叫 `public.core_wallet_apply_transaction(..., 'coin', 'credit', ...)`。
  唯一例外是 `farm_v2_bank.transfer` 內部（金幣轉換）。
- 不得因為福田錢包失敗而回退到中央錢包。
- 不得修改中央錢包核心、水晶機制與既有獎勵數值。

## 四、自動化防線

`artifacts/api-server/src/lib/farm-coin-wallet-isolation.test.ts` 會掃描所有 farm SQL：

- 出現新的 `core_wallet_apply_transaction(..., 'coin', 'credit', ...)` 即失敗。
- 已存在的違規列在 `BASELINE`，只能減少；修好一項必須同步刪除該筆。

## 五、歷史錯誤入帳的修正原則

1. 只修正「福田來源卻進中央錢包」的金幣列，不動水晶。
2. 總量不變：先以反向交易沖銷中央那一筆，再以同一金額、同一冪等鍵前綴 `farm-v2:reclass:` 入福田錢包。
3. 不重複發獎：以 `core_wallet_ledger.idempotency_key` 去重，沖銷鍵為 `reversal_of`。
4. 修正前先跑盤點查詢（見 `docs/farm-coin-wallet-audit-20261220.md` 第三節），確認筆數與金額。
