# 洞府陳設位｜核定底圖前端修復（2026-12-17）

分支 `codex/farm-cave-display-port-20261217`，以 b11（`035648d1`）為基準，只移植陳設位相關修改：
舊修復分支 `codex/farm-formation-ui-20261217` 的靈陣面板差異（`FarmWorkshopPanel.tsx`、
`FarmV2AuthenticatedView.tsx` 靈陣段落、`FarmWorkshopPanel.formations.test.tsx`）**未移植**，
避免覆蓋小威已上線的靈陣修正。

## 改動

| 檔案 | 內容 |
| --- | --- |
| `public/images/farm/cave-display-dashboard/{desktop,mobile}.webp` | 核定底圖原檔（1536×1024、1024×1536），不裁切、不重繪 |
| `FarmCaveLingyunPanel.tsx` | `<picture>` 依 767px 切換桌機／手機底圖；新增四個數值欄位與「獲得方式」欄；`acquisition` prop |
| `farmCaveLingyunPanel.css` | 以百分比座標把數值、圖像、按鈕對位到核定底圖；底圖已有的固定文字（洞府靈韻／陳設位／解鎖狀態／解鎖門檻／獲得方式／放置陳設品）不再重複繪製 |
| `caveDecorPlacement.ts` | `caveDecorAcquisition()`：第 1～5 位讀琳琅閣目錄、第 6 位讀限定陳設的 `sourceLabel`，不臆造取得方式 |
| `FarmSceneInteractionLayer.tsx`、`FarmV2AuthenticatedView.tsx` | 把核定取得方式接到面板 |

## 驗收

- `npx vitest run`：**1092 passed / 87 skipped**（1175→1179 條，新增 4 條陳設位測試）
- `tsc --noEmit`：`qiankun-farm`、`api-server` 皆 0 error
- 實機瀏覽器截圖（同一份 CSS 與 DOM 結構）：`desktop-1536x1024.png`、`short-desktop-1366x768.png`、`mobile-390x844.png`
- 六個陳設位：`snapshot.slots` 固定 6 筆、門檻 0/20/40/60/80/100，左右鍵以 `(slot-1+delta+6)%6+1` 循環

## 尚未執行（缺憑證）

- 正式站部署（無 Vercel 憑證）
- 候選站批次收成實機驗收（無候選站網址與測試帳號）
