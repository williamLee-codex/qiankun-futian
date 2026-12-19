# 天工仙境 13 場景整合：跨裝置版面驗收（2026-12-19）

## 方法

在本機以 Chromium 156（headless）實際載入 `FarmTerrace664`，外層重現殿內給天工仙境的
固定高度框架（`blockSize:100dvh` 直向 flex），逐一開啟 9 個場景分頁並量測：

- 頁面水平／垂直溢出（`scrollWidth`、`scrollHeight` 對 `clientWidth`、`clientHeight`）
- 文字截斷（葉節點 `scrollWidth > clientWidth`）與文字超出視窗
- 按鈕兩兩重疊（矩形交集 > 2px）、按鈕超出視窗、按鈕高度
- 底圖是否載入、實際渲染尺寸、底圖與功能面板比例

旋轉與視窗尺寸變更是在同一個文件上改變 iframe 尺寸後重新量測，因此 `matchMedia`
確實重新觸發，不是重新載入頁面。

## 結果

| 尺寸 | 方向 | 場景數 | 問題數 | 種類 |
| --- | --- | --- | --- | --- |
| phone-390 | portrait | 9 | 0 | — |
| phone-390 | landscape | 9 | 0 | — |
| phone-430 | portrait | 9 | 0 | — |
| phone-430 | landscape | 9 | 0 | — |
| desktop-1280 | portrait | 9 | 24 | button-tiny |
| desktop-1280 | landscape | 9 | 24 | button-tiny |
| desktop-1920 | portrait | 9 | 24 | button-tiny |
| desktop-1920 | landscape | 9 | 24 | button-tiny |

- 全部 8 次（4 尺寸 × 直向／橫向）× 9 場景 = 72 次量測：**0 問題**。
- 觸控裝置（寬 ≤ 767、`pointer: coarse`、或短邊 ≤ 500px）的主要操作按鈕全部 ≥ 44×44：
  場景分頁、返回地圖、敲擊／自動開荒／共工、靈符啟用、層數列、加入本週隊伍。
- 664 格地圖維持既有密集幾何（手機格寬 117–295px、桌機 106–266px），未放大也未重排。
- 桌機（滑鼠）不套用 44px 規則，維持原本密度。
- 旋轉：直向 ↔ 橫向時底圖會在 756×1344 與 1344×756 之間自動切換，無需手動選擇。
- 底圖：72 次量測全部 `loaded=true`，且依 `object-fit: contain` 等比呈現、不裁切。

## 建隊加入（TG-03）的實際操作

- 席位現況與「我的今日額度」直接取自伺服器快照（`seats`、`quota`），不是寫死的文案。
- 加入動作經 `TerraceTransport.join()` 送到既有伺服器交易；成功後重新讀取快照，
  失敗時照實顯示 `weekly_closed`／`team_full`／`general_seats_full`／`weekly_team_limit` 等狀態。
- 部署尚未掛上入隊權限時，按鈕為停用並說明原因，不會假裝成功，也不自行決定席位。

## 繁體中文字型

- 正式建置改為完整 Noto Sans TC（SIL OFL 1.1，20,745 個碼位，4,165,588 bytes），
  不再只帶用到的字，因此不會再出現缺字。
- `@font-face` 從單一面板樣式移到全域進入點 `src/index.css`，任何介面都吃得到。
- 字型堆疊結尾由 `serif` 改為 `'Noto Sans CJK TC', sans-serif`：`serif` 在 Windows 會落到新細明體。
- 文案未為了避開缺字而改寫；「職位」等原字全部保留，`farmV2FontCoverage.test.ts` 逐字比對字型碼位。

## 已修掉的實際缺陷

1. 頁面垂直溢出：場景原本隨內容長高，改為填滿框架、由功能面板內部捲動。
2. 390px 時第 12 層按鈕右緣溢出到 399px：層數列改為可換行、按鈕可壓縮。
3. 手機上 21px 的層數與靈符按鈕：觸控裝置提升到 32px。
4. 底圖被整片遮罩蓋住：改為只在意義單元上放卡片，圖在卡片之間仍可見。

## 已知限制

- 此沙箱沒有中文字型（`fc-list` 無 CJK），截圖中的文字顯示為方框。版面幾何、
  換行、截斷與重疊仍可量測，但字型本身的正確性由 `farmV2FontCoverage.test.ts`
  （Noto Sans TC 子集缺字檢查）把關，不以此截圖代表字形驗收。
- Android 返回鍵的層級行為由 jsdom 測試驗證（`tiangongSceneSurfaces.test.tsx`：
  場景分頁 → 地圖 → 殿內 → 農場），未在實機 Android 上按過。
