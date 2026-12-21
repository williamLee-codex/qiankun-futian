# 建隊前端接線：隔離驗收清單

基準：`cc75b85e`（已驗收原生交易）＋ OH 候選 `1dcfbe1b`（隊名審核與建隊前端）。

差異只有前端：`FarmTeamCreatePanel.tsx`、`teamNameReview.ts`、`teamCreateOutcome.ts`、
`FarmTerrace664.tsx`、`farmTerrace664Transport.ts`、`terrace664Transport.ts`。未改任何 SQL、
未改 `farm-v2.ts` 的原生建隊路由、未安裝舊 0012。

## 自動化（HTTP 層）

```bash
TERRACE_API_BASE=http://127.0.0.1:8080 \
TERRACE_LAUNCH_TOKEN=<既有 launch 權杖> \
TERRACE_APPROVED_NAME=<已核定隊名> \
TERRACE_UNAPPROVED_NAME=<未核定隊名> \
node verify-team-create-http.mjs
```

期望結尾：`TEAM_CREATE_HTTP_ALL_PASS`。

## 人工（畫面層，桌機與手機各一次）

| # | 步驟 | 期望 |
|---|---|---|
| 1 | 隊名留空後按「建立隊伍（88 金幣）」 | 按鈕不可按；狀態列顯示「請輸入隊名。」 |
| 2 | 輸入未核定隊名後送出 | 顯示「隊名尚未通過審核。」；餘額不變 |
| 3 | 用已存在隊名送出 | 顯示「隊名已被使用，請換一個。」；餘額不變 |
| 4 | 用新核定隊名送出 | 顯示「隊伍已建立，隊長入第 1 席，扣除 88 金幣。」；畫面餘額比送出前少 88；本人於第 1 席 |
| 5 | 斷網後送出，恢復後再按一次 | 顯示「未能確認建隊結果，請以同一筆重試。」或最終成功一次；錢包只扣一次 88 |
| 6 | 本週已有隊伍時再送出 | 顯示「本週已建立過隊伍。」；不得重複送出、不得再扣款 |
| 7 | 手機直向操作 1–6 | 按鈕與輸入框可點範圍 ≥ 44×44px，文字不截斷 |

## 不在本清單

隨機配隊、自動開荒（小威負責）；正式開關、正式資料庫、部署均不動。
