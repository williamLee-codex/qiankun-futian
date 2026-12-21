import {
  FULL_TEAM_DAILY_TAPS, SEATS, SEAT_ROLE_LABELS, TAP_QUOTA, WEEKLY_TAPS,
  dailyTapsForSeat, seatAssistBonus, seatRole,
} from "./terrace664Spec";
import type { TerraceQuota, TerraceSeat } from "./terrace664Transport";

const ROLES = [1, 2, 4, 7].map(seat => ({
  seat,
  role: SEAT_ROLE_LABELS[seatRole(seat)],
  taps: dailyTapsForSeat(seat),
  assist: seatAssistBonus(seat),
  range: seat === 1 ? "1" : seat === 2 ? "2–3" : seat === 4 ? "4–6" : `7–${SEATS}`,
  count: seat === 1 ? 1 : seat === 2 ? 2 : seat === 4 ? 3 : SEATS - 6,
}));

const STATUS_TEXT: Record<string, string> = {
  ok: "已入隊，席位與額度立即生效。",
  already_joined: "本週已在這支隊伍。",
  weekly_closed: "本週梯田未開放，暫停入隊。",
  weekly_team_limit: "本週已加入三支隊伍，無法再入隊。",
  team_full: "隊伍已滿 50 席。",
  general_seats_full: "一般席位已滿，需等空席釋出。",
  unknown_team_week: "這支隊伍本週沒有可用的梯田。",
  unconfirmed: "入隊結果未確認，請重新讀取後再試。",
};

export type TiangongTeamJoinPanelProps = {
  seats: readonly TerraceSeat[];
  quota: TerraceQuota | null;
  /** Present only when the deployment mounts the attested join authority. */
  onJoin?: () => void;
  onMatch?: () => void;
  matching?: boolean;
  matchStatus?: string;
  joining?: boolean;
  status?: string;
};

/**
 * 建隊加入: live seat occupancy from the authoritative snapshot, the approved
 * seat rules, and the join action itself. Joining is a server transaction; the
 * panel never decides a seat, a quota or a membership on its own.
 */
export function TiangongTeamJoinPanel({ seats, quota, onJoin, joining = false, status = "", onMatch, matching = false, matchStatus = "" }: TiangongTeamJoinPanelProps) {
  const occupied = seats.length;
  const free = Math.max(0, SEATS - occupied);
  const generalFree = Math.max(0, SEATS - 6 - seats.filter(seat => seat.seat > 6).length);
  const notice = status ? STATUS_TEXT[status] ?? status : "";

  return (
    <div className="terrace664__panel">
      <h4>建隊加入</h4>
      <p className="terrace664__hint">加入時補空席，額度屬於席位，接手者立即沿用。</p>

      <ul className="terrace664__rulelist">
        <li>目前席位 {occupied}／{SEATS}，空席 {free}；一般席位空 {generalFree}。</li>
        <li>我的今日額度：印記 {quota ? quota.stampRemaining : TAP_QUOTA.mark}・協力 {quota ? quota.assistRemaining : 0}・合計 {quota ? quota.remaining : TAP_QUOTA.mark}。</li>
        <li>入隊條件：本週梯田已開放、本週未滿三支隊伍、隊伍未滿 {SEATS} 席，並有空席。</li>
        <li>好友直接入隊需與隊長互為好友；其餘由伺服器配隊補位。</li>
      </ul>

      <table className="terrace664__thresholds">
        <thead><tr><th>席位</th><th>職位</th><th>人數</th><th>每日敲擊</th></tr></thead>
        <tbody>
          {ROLES.map(entry => <tr key={entry.seat}>
            <td>{entry.range}</td>
            <td>{entry.role}</td>
            <td>{entry.count}</td>
            <td>{entry.taps}（印記 {TAP_QUOTA.mark}＋協力 {entry.assist}）</td>
          </tr>)}
        </tbody>
      </table>

      <div className="terrace664__actions">
        <button type="button" className="terrace664__primary" onClick={onJoin} disabled={!onJoin || joining}>
          {joining ? "加入中…" : "加入本週隊伍"}
        </button>
        <button
          type="button"
          className="terrace664__primary"
          onClick={onMatch}
          disabled={!onMatch || matching}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          {matching ? "配隊中…" : "隨機配隊"}
        </button>
      </div>
      <p className="terrace664__message" role="status">
        {matchStatus || (onJoin ? notice || `滿編每日 ${FULL_TEAM_DAILY_TAPS} 次、每週 ${WEEKLY_TAPS} 次。` : "此部署尚未開啟入隊通道，暫停受理；席位與額度仍為即時資料。")}
      </p>
    </div>
  );
}
