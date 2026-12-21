# 福田金幣 migration 安裝順序（正式流程唯一來源）

`install-order.json` 是機器可讀版本，`farm-coin-install-order.test.ts` 會驗證它。

| 順序 | 檔案 | 內容 |
|---|---|---|
| 1 | `lib/db/migrations/0004_farm_v2_local_coin_bank.sql` | 福田錢包與帳本本體 |
| 2 | `0006_farm_v2_coin_wallet_isolation.candidate.sql` | 獎勵改入福田、來源白名單 |
| 3 | `0007_farm_v2_transfer_atomicity.candidate.sql` | 金幣轉換原子性、狀態與恢復 |
| 4 | `0008_farm_v2_coin_receipts.candidate.sql` | 簽到／補簽／全勤金幣收據 |
| 5 | `0009_farm_v2_remaining_coin_wiring.candidate.sql` | 每週任務、作物、通用獎勵、沖銷 |
| 6 | `0010_farm_v2_coin_debit_and_refund.candidate.sql` | 金幣扣款改福田、退款回原錢包、明細白名單 |

## 歷史安裝檔與回滾檔

`artifacts/api-server/docs/sql/` 下的舊安裝檔與 `*.rollback.sql` **保留但不得進入正式安裝流程**：

- 舊安裝檔是當時環境的一次性腳本，內容仍會把金幣寫進中央錢包。
- 回滾檔只允許在明確回滾演練時單獨執行，不得與 forward migration 混用。
- 兩者都列在 `install-order.json` 的 `archived` / `rollbackOnly`，測試會檢查它們不在 `order` 內。
