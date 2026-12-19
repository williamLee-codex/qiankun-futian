import {
  FULL_TEAM_DAILY_TAPS, SEATS, SEAT_ROLE_LABELS, TAP_QUOTA, WEEKLY_TAPS,
  dailyTapsForSeat, seatAssistBonus, seatRole,
} from "./terrace664Spec";

const ROLES = [1, 2, 4, 7].map(seat => ({
  seat,
  role: SEAT_ROLE_LABELS[seatRole(seat)],
  taps: dailyTapsForSeat(seat),
  assist: seatAssistBonus(seat),
  range: seat === 1 ? "1" : seat === 2 ? "2–3" : seat === 4 ? "4–6" : `7–${SEATS}`,
  count: seat === 1 ? 1 : seat === 2 ? 2 : seat === 4 ? 3 : SEATS - 6,
}));

/**
 * 建隊加入: the approved seat rules, read only. Joining happens on the server
 * when a player takes an empty seat; this panel sends no request of its own.
 */
export function TiangongTeamJoinPanel() {
  return (
    <div className="terrace664__panel">
      <h4>建隊加入</h4>
      <p className="terrace664__hint">加入時補空席，額度屬於席位，接手者立即沿用。</p>
      <table className="terrace664__thresholds">
        <thead><tr><th>席位</th><th>角色</th><th>人數</th><th>每日敲擊</th></tr></thead>
        <tbody>
          {ROLES.map(entry => <tr key={entry.seat}>
            <td>{entry.range}</td>
            <td>{entry.role}</td>
            <td>{entry.count}</td>
            <td>{entry.taps}（印記 {TAP_QUOTA.mark}＋協力 {entry.assist}）</td>
          </tr>)}
        </tbody>
      </table>
      <ul className="terrace664__rulelist">
        <li>席位上限 {SEATS} 席；滿編每日 {FULL_TEAM_DAILY_TAPS} 次、每週 {WEEKLY_TAPS} 次。</li>
        <li>額度記在席位而非個人，換人接手不會重算。</li>
        <li>本頁僅說明規則；實際入隊由伺服器在有空席時完成。</li>
      </ul>
    </div>
  );
}
