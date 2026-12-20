# 天工仙境後端交易接線稽核（2026-12-20）

基準：`integrate/farm-v2-unified-20261217` @ `90aeb4dc`。本表只記錄**現況**，除建隊加入外沒有改動任何交易。

判讀方式：`路由` = Express 是否掛載；`權威` = 是否真的把請求送進資料庫交易函式；`狀態` = 部署實際會回什麼。

| 交易 | 前端路徑 | 路由 | 權威（DB 交易） | 現況 | 本次改動 |
| --- | --- | --- | --- | --- | --- |
| 敲擊 | `farm/v2/terrace/grid/tap` | 已掛（`mountFarmTerraceGridWrites`） | `run` 未提供 → `enabled()` 永假 | 503 `FARM_TERRACE_WRITE_UNAVAILABLE`；交易函式只在隔離候選 | 無 |
| 自動開荒 | 同上 `tap` 帶 `auto:true` | 同上 | 同上（`auto_hit_run_at` 未接） | 503，同上 | 無 |
| 天道事件 | 隨敲擊收據 `event` 欄位；`grid/quests` 為讀取 | `grid/quests` 已掛但 `provider` 未提供 | `event_apply_at` 未接 | 503 `TERRACE_QUESTS_UNAVAILABLE`；事件不會單獨寫入 | 無 |
| 天工靈符 | `grid/talisman`、`grid/talisman/damage` | 已掛 | `run` 未提供 | 503 | 無 |
| 共工神石 | `grid/gonggong` | 已掛 | `run` 未提供 | 503 | 無 |
| 尋寶／仙緣珍藏 | `farm/v2/terrace/treasure-display` | 已掛，`pool` 直連 | `farm_v2_terrace_treasure_snapshot` / `_display_edit` | 已接線，需 `FARM_V2_TERRACE_TREASURE_DISPLAY_ENABLED=1`；未設則 503 | 無 |
| 寶箱 | `farm/v2/terrace/chests` | 已掛，`pool` 直連 | `farm_v2_terrace_chest_delivery.read_mine` / `open_mine` | 已接線，需 `FARM_V2_TERRACE_CHEST_ENABLED=1` | 無 |
| 勳章 | `/farm/v2/merit` | 已掛 | 讀：`farm_v2_merit_wallet` / `_donations` / `_mountains`；寫：`commitMerit` 未提供 | 讀可用（`FARM_V2_MERIT_ENABLED=1`）；獻勳／立山回 503 `MERIT_TRANSACTION_UNAVAILABLE` | 無 |
| 三榜 | `farm/v2/terrace/grid/boards` | 已掛，`pool` 直連 | `farm_v2_terrace.read_grid_boards_v1` + schema attestation | 已接線，需 `FARM_V2_TERRACE_GRID_664_ENABLED=1` 且 `FARM_V2_TERRACE_GRID_BOARDS_ENABLED=1` | 無 |
| 會員畫面資料 | `/farm/v2/terrace/hud` | 已掛 | `farm_v2_terrace_read_stage.read_hud` + 資料庫名 attestation | 已接線，需 `FARM_V2_TERRACE_STAGE_HUD_ENABLED=1` | 無 |
| 仙果寶閣 | `farm/v2/terrace/fruit-shop` | 已掛，`pool` 直連 | `farm_v2_terrace_fruit_shop_view` / `farm_v2_terrace_fruit_shop_order` | 已接線，需 `FARM_V2_TERRACE_FRUIT_SHOP_ENABLED=1`；餘額與庫存由資料庫判定 | 無（數值未動） |
| 建隊加入 | `farm/v2/terrace/team/join` | **本次新增並掛載** | `farm_v2_terrace.team_join_request_at`（隔離候選），底層仍是 `law_join_at` | 本次接線；`FARM_V2_TERRACE_TEAM_JOIN_ENABLED=1` 且遷移完成才開 | **是** |

## SQL 目標是否真的存在（接線核對）

路由呼叫的函式都有已提交的定義，不是只寫在文件裡：

| 路由 | SQL 目標 | 定義位置 |
| --- | --- | --- |
| 仙果寶閣 | `public.farm_v2_terrace_fruit_shop_view` / `farm_v2_terrace_fruit_shop_order` | `lib/db/migrations/0015_farm_v2_terrace_fruit_shop.sql` |
| 仙緣珍藏 | `public.farm_v2_terrace_treasure_snapshot` / `farm_v2_terrace_treasure_display_edit` | `lib/db/migrations/0016_farm_v2_terrace_treasure_display.sql`、`0021_farm_v2_terrace_treasure_ownership_on_order.sql` |
| 寶箱 | `farm_v2_terrace_chest_delivery.read_mine` / `open_mine` | `artifacts/api-server/docs/sql/farm-v2-terrace-chest-http-stage.sql` |
| 三榜／HUD | `farm_v2_terrace.read_grid_boards_v1` / `read_stage.read_hud` | 隔離候選 `release-preflight` 與 stage SQL |

## 為什麼敲擊／靈符／共工不一起接

`farm-v2.ts` 的註解與路由本身寫明「Installed routes are closed until the attested atomic authority is wired」。這些交易需要伺服器端的
`hit_at`、`tian_mark_activate_at`、`gonggong` 等函式先進入正式遷移，且要有一份可 attest 的原子權威；目前 repo 內只有隔離候選 SQL，
沒有部署紀錄。依本次指示「已完成者不得重新開發」，這四項維持原狀並在此記錄，不自行補一份新的權威。

## 建隊加入與既有機制的關係

- 席位分配、每週三隊上限、週一 05:00–08:00 關閉、隊長／好友／隨機配隊規則全部沿用 `law_join_at`，本次沒有重寫任何一條規則。
- 新增的只有：請求收據表 `team_join_receipts`（`(actor_id, request_id)` 主鍵）與外層函式 `team_join_request_at`。
- synthetic-only guard 保留：外層函式的 guard 檢查隔離旗標、`127.0.0.1`、`postgres` 資料庫、`law_join_at` 存在、收據表不存在；
  正式資料庫上執行會直接 `RAISE EXCEPTION`，與 `law_join_at` 一致。
- 玩家身分仍由啟動 session（`res.locals.authenticatedUserId` + `authenticatedAppId='qiankun-futian'`）決定，body 內的任何 id 都會被 400。
