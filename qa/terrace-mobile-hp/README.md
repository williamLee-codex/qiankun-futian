# 第十二層手機靈障數字｜隔離驗收

原始壓縮包中的 React 候選沿用既有 664 格身份與四向相鄰。第十二層手機 7 欄 × 19 列保留；修補只有**密格數字**，不改場景、格位、座標、點擊按鈕、傷害、榜單、其他模組或正式部署。

- 320×480 太古遺境的原始候選 119 個非零靈障數字都被格內裁切。新候選在密格放寬數字裁切範圍，維持淡金、10px 橫向寬度、右下角、不攔截觸控；低於 500px 時只做輕微的垂直壓縮，使 19 列不疊字。不加黑底、進度條或捲動條。0 的格不顯示數字。
- 實際 Chromium 原圖測試：可能出現的第十二層 **11 景 × 6 種手機直式尺寸（320×480 至 430×932）**；另 12 組橫式／桌機確認完整 120 格。手機檢查數字不重疊／裁切、沒有水平溢出。對照修補前後，格網外框、每格座標及合法按鈕一樣；另以觸控及鍵盤命中合法格，非法第 120 格未變為可敲。
- 使用 [既有 12/13 完整素材包](https://chatgpt.com/library?file_id=libfile_392e525bb6a88191a1193d2caddc5103) 的原始背景 PNG，檢查透明地形、裂痕及原始背景。原始 PNG 原封不動供隔離畫面讀取，沒有重出或拉伸。圖層中獨立水閘不在此驗收範圍，測試暫時隱藏其疊圖；畫面是梯田元件，不含入口頁及正式主操作面板。
- 重跑：使用 [前一版格網 ZIP](https://drive.google.com/file/d/10vvjQ4N_Z7Ixfo0ya1M-NxuzA1Fe2tP_/view)、[地形附包](https://drive.google.com/file/d/12hvwcMkvDGxcYGofgRjmwFag0NToNYzF/view) 與上述素材；先套 `grid-664.patch` 再用 `hp-mobile.patch`。完整 red/green 驗收用 `verify-mobile.sh`，定義 `TERRACE_GRID_SOURCE`（格網解包目錄）、`TERRACE_SCENES`、`TERRACE_EXTRA_ART`、`TERRACE_CHROMIUM`、`NODE_PATH`（esbuild/React/Playwright 套件所在）。有正式預覽與 Android 實機才可做下一次驗收，不把 Chromium 視窗模擬當 Android 實機。
