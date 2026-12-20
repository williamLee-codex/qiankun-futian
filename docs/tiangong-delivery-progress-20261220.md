# 天工仙境交付進度（2026-12-20）

分支：`integrate/farm-v2-unified-20261217`　起點：`90aeb4dc`

每完成一個階段就更新本表並提交，最後一列即小威接手的實際狀態。

| 進度 | 內容 | 驗收 | Commit |
| --- | --- | --- | --- |
| 10% | 9 項交易＋仙果寶閣／仙緣珍藏接線稽核（唯讀） | `docs/tiangong-backend-wiring-audit-20261220.md` | `3fdf197a` |
| 20% | 建隊加入交易契約 `install.sql`（收據表＋外層函式＋最小權限＋guard 保留） | 隔離 PG 安裝通過 | `3fdf197a` |
| 30% | 交易本體驗收：入隊／重送／換隊重送／席位遞補／重複入隊／週上限／未知隊伍／關閉窗／輸入驗證／滿編 | `proof.sql` 13 個斷言 | `3fdf197a` |
| 40% | 權限、回滾、併發驗收 | `verify.sh`：anon/authenticated 拒絕、誘發錯誤回滾、顯式回滾、同 id 併發、雙 id 競爭、adapter 週次守衛 | `3fdf197a` |
| 50% | HTTP 路由 `farm/v2/terrace/team/join`（身分、形狀、header 綁定、狀態投影） | `farm-v2-terrace-team-join.test.ts` 6 項 | `3fdf197a` |
| 60% | 路由掛載與 clock 週次守衛 adapter | `farm-v2.ts` 接線；隔離 PG adapter 案例 20–21 | `3fdf197a` |
| 70% | 客戶端 transport `join` 接線、durable request id、終止狀態 | `farmTerrace664Transport.test.ts` 新增 4 項 | `3fdf197a` |
| 80% | 迴歸：terrace664 前端 81 項、`tsc` 前端 0 錯 | 見下 | `3fdf197a` |
| 85% | 仙果寶閣／仙緣珍藏整合核對：訂單、重送、換 SKU 衝突、已擁有、陳設放置、24 筆目錄逐欄比對 | `tian-gong-shops-integration-20261220/verify.sh` | `88e31acf` |
| 90% | 真實 socket 上的 HTTP 驗收（403／400／405＋Allow／404／no-store 收據） | `farm-v2-terrace-team-join-http.test.ts` 4 項 | `a3676cc6` |
| 95% | 迴歸：17 檔／122 項測試、前端 `tsc` 0 錯、三支 CI 全綠 | 見下 | `a3676cc6` |
| 100% | 文件：稽核表、驗收紀錄、進度表，集中於整合分支交小威 | 本檔 | 本筆提交 |


## 已知限制

- 敲擊／自動開荒／天道事件／天工靈符／共工神石維持「路由已掛、權威未接」，本次依指示不重新開發。
- `general_seats_full` 在既有 `law_join_at` 中會被 `team_full` 先攔下，屬既有順序，未改動。
- 正式部署需小威將 `install.sql` 轉為遷移並開 `FARM_V2_TERRACE_TEAM_JOIN_ENABLED=1`。
