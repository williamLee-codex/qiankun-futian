# W51 週榜排程 404：原因與修復

## 結論（程式碼可證）

`deploy/farm-v2-api/vercel.json` 的 cron `GET /api/farm/v2/rank-settlement/sweep`（每日 21:00 UTC）
進入 `runFarmV2RankMailSweep` 後第一行就判斷旗標：

```ts
if (env.FARM_V2_RANK_MAIL_ENABLED !== "1")
  return { status: 404, body: { error: "FARM_V2_RANK_MAIL_DISABLED" } };
```

**404 不是路由不存在，是旗標沒開。** 旗標預設關閉，因為 0051 的
`public.farm_v2_rank_mail_maintenance()` 與其授權必須先驗證（原始檔在
`artifacts/api-server/docs/sql/original-0051-recovery/rank-mail/0025-formal-guarded.sql`）。
W51 因此從未結算，榜單讀取自然沒有資料。

三種可能的阻擋，全部可用唯讀端點確認：

```
curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/farm/v2/rank-settlement/status
```

回傳 `blockers` 會列出：旗標未開、維護函式未安裝、或 settlement／mail 控制旗標全關。

## 修復步驟（依序）

1. **確認 0051 已安裝**：`status.routinePresent` 必須為 `true`。
   未安裝就先套用 `original-0051-recovery/rank-mail/0025-formal-guarded.sql`（含授權）。
2. **開啟控制旗標**：`farm_v2_rank.rank_settlement_control.enabled = true`；
   若要寄獎勵信，另開 `reward_mail_control.send_enabled / claim_enabled`。
3. **開環境旗標**：`FARM_V2_RANK_MAIL_ENABLED=1`（同時確認 `CRON_SECRET` 已設定）。
4. **補結算 W51**：`docs/sql/candidates/tools/farm_v2_rank_backfill.sql`

   預覽（不改任何資料）：
   ```
   psql -v ON_ERROR_STOP=1 -v week=2026-W51 -f farm_v2_rank_backfill.sql
   ```
   正式提交（`-v commit=1` 與 `farm_v2.rank_backfill_apply=yes` 兩個開關都要開）：
   ```
   psql -v ON_ERROR_STOP=1 -v week=2026-W51 -v commit=1         -c "set farm_v2.rank_backfill_apply='yes'"         -f farm_v2_rank_backfill.sql
   ```
   - 週界線**一律取自既有** `farm_v2_rank.rank_cycle_bounds('week', ...)`
     （台灣時間週一 05:00 換週），腳本不自行計算星期日 23:59；
     W51 實測 bounds：`2026-12-14 05:00+08` → `2026-12-21 05:00+08`，
     tick 以 `ends_at - 1s` 呼叫。
   - 只呼叫官方 `run_rank_settlement_tick`，**不重新實作任何派獎規則**。
   - 只有「本週 finalized 且無 pending_source」才寫入
     `farm_v2_rank.backfill_log(week_key primary key)`；
     零筆、pending_source、未 finalized 一律不寫，保留可重試。
   - 同週第二次執行直接 SKIP → 防重複補結算。
5. **驗證**：再次呼叫 status 端點，`sweepWouldReturn` 應為 200；
   手動觸發 sweep 應回 `{status:'registered'|'finalized',...}` 而非 404／`paused`。

## 為什麼不能直接改 404 為 200

sweep 會實際結算與發信。旗標關閉時回 200 會讓 cron 誤以為成功、
把「未結算」掩蓋成「已結算」。保留 404、但在 body 說明原因並提供 status 端點，
是可觀測性與安全性之間的取捨。
