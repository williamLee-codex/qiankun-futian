# 乾坤福田 V2｜天工寶箱獨立交付

此分支以目前已發布的乾坤福田前端 source e6a5e2ddc62bba295d5fda706bc0ac6b1047f3e2 為基線，保留琳琅閣 50 件及現有功能。天工寶箱獨立交付，不發布共用 API，不更動正式資料庫，不呼叫付費 API。

## 寶囊
- 既有乾坤寶囊的寶箱分頁增加三個品階、已封存數量、單開／批開、開後結果與未確認時的原請求重試。使用核定的三張透明 PNG 原圖。
- 未注入寶箱 transport 時不啟用，既有道具、洞府選物、倉庫及其他分頁不改。
- 狀態與數量以伺服器為準；不設客戶端抽獎。本地固定發獎條件及 TTL 角色僅供合成驗收。

## API 變更清單
| 方法 | 路徑 | 契約 |
| --- | --- | --- |
| GET | /api/farm/v2/terrace/chests | 既有 Farm 登入身分；不接受 query/body；僅回 status 和 sealed.F/L/X |
| POST | /api/farm/v2/terrace/chests | 僅接受 tier=F/L/X、mode=one/all、id=UUID；回開啟的 items 及 totals；沒有未開獎勵 |
- 所有使用者身分只來自既有 Farm 伺服器驗證，不信任客戶端傳入帳號。只允許 Farm App。無快取；未確認發獎保留同一個請求識別碼。
- Handler：artifacts/api-server/src/routes/farm-v2-terrace-chest.ts；客戶端：farmV2ApiClient.ts 的 terraceChestTransport；mount-farm-terrace-chest.ts 為待整合掛載點。
- 掛在現有 Farm 登入中介層之後，開關 FARM_V2_TERRACE_CHEST_ENABLED 預設關閉。mount 呼叫 read_mine(uuid) 與 open_mine(uuid,uuid,text,integer)；整合者須把它們接至正式最小權限資料庫的原子開箱程序，不能使用 qa/ 合成程序。
- 沒有掛上正式路由或啟用遊戲 transport；目前正式 API 封包尚未核對。**共用 API 的正式接線、遷移核准、整合驗收、還原與部署由指定的整合對話處理。** 不得發布合成測試服務或執行 synthetic-664-bag-install.sql.gz 到正式庫。

## 驗收結果
- 最新前端基線：738 項通過，87 項既有跳過；前後端 TypeScript 與前端正式模式建置成功。
- Chromium 1366×768、393×852、320×640 各自以新的隔離 PostgreSQL 17 實跑：自動開荒轉不周山，未開獎勵隱藏、單開、批開、遺失回應後關閉再進寶囊重送；每輪都是 2 筆開箱、2 筆獎品，無重複發放。
- 用既有登入中介層、兩個合成帳號及隔離 PostgreSQL 驗證帳號隔離、相同請求編號各自領獎、同帳號併發重送只發一次、撤銷登入拒絕。
- 受保護線上預覽曾在指定 Neon 測試庫完成舊 QA 介面開箱及兩敲轉不周山，並確認樣本/角色已清理；目前最新寶囊使用本地 Chromium 重驗，並不是正式線上接線。
- 舊正式 API 封包做過可回復演練，既有健康檢查、未登入狀態/加成保護不變；舊封包不可充當現行正式版。獨立驗收已完成，正式整合驗收未做。
