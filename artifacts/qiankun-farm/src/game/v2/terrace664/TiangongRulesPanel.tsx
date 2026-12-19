import {
  BOARD_LABELS, BOARD_SCORE_BASIS, FULL_TEAM_DAILY_TAPS, MARKS_PER_STRIKE, SEATS,
  TAP_QUOTA, TERRACE_LAYER_COUNT, TERRACE_TOTAL_BARRIER, TERRACE_TOTAL_SLOTS, WEEKLY_TAPS,
} from "./terrace664Spec";

/**
 * 規則說明: one read-only page assembled from the approved constants, so the
 * numbers on screen cannot drift from the spec the server enforces.
 */
export function TiangongRulesPanel() {
  return (
    <div className="terrace664__panel">
      <h4>規則說明</h4>
      <ul className="terrace664__rulelist">
        <li>仙緣梯田共 {TERRACE_LAYER_COUNT} 層、{TERRACE_TOTAL_SLOTS} 格，總靈障 {TERRACE_TOTAL_BARRIER}。</li>
        <li>每一格只能敲擊相連的格子；未連通的格子保持鎖定。</li>
        <li>印記每日 {TAP_QUOTA.mark} 次，其餘次數為協力；每週上限 {WEEKLY_TAPS} 次。</li>
        <li>席位上限 {SEATS} 席，滿編每日 {FULL_TEAM_DAILY_TAPS} 次；額度記在席位。</li>
        <li>每擊印記 {MARKS_PER_STRIKE.min}–{MARKS_PER_STRIKE.max} 枚，由伺服器結算。</li>
        <li>三榜：{BOARD_LABELS.harmony}按隊，{BOARD_LABELS.craft}與{BOARD_LABELS.breach}各取個人最高單隊成績。</li>
        <li>破岩符只用於岩石格；震山符與共工神石依核定條件開放。</li>
        <li>共工神石在十二層全部清空後開放，自動開荒不計入共工。</li>
        <li>計分基準：{BOARD_SCORE_BASIS}，跨隊累加不存在。</li>
        <li>寶箱、仙果寶閣、仙緣珍藏各自獨立結算，不影響梯田進度。</li>
      </ul>
    </div>
  );
}
