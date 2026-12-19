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

- 手機 390×844、430×932（直向與橫向）：**0 問題**。無水平溢出、無文字截斷、無按鈕重疊、無超出視窗。
- 桌機 1280×800、1920×1080（直向與橫向）：僅「層數列」與靈符「啟用」按鈕高度 21px。
  這是滑鼠操作的既有密度設計，未變更；觸控裝置（`pointer: coarse` 或短邊 ≤ 500px）已提升到 32px。
- 旋轉：直向 ↔ 橫向時底圖會在 756×1344 與 1344×756 之間自動切換，無需手動選擇。
- 底圖：72 次量測全部 `loaded=true`，且依 `object-fit: contain` 等比呈現、不裁切。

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
