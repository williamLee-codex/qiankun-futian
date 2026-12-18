import type { ReactNode } from "react";
import type { SignInRewardPreviewData } from "./FarmSignInRewardPreview";
import { FarmSignInDayBadge } from "./FarmSignInRewardPreview";
import type { SignInSnapshot } from "../../signInBridge";

export const signInPanelArt = `${import.meta.env.BASE_URL}images/farm/30-day-signin-panel.png`;
const rowTops = [147, 286, 418, 545, 674];
const columnLefts = [100, 272, 444, 615, 787, 959];
const fullAttendanceKeys = ["coins", "crystals", "spirit_sand", "jade_marrow", "perfect_attendance_badge"] as const;
const pos = (left: number, top: number, width: number, height: number) => ({
  left: `${left / 15.36}%`, top: `${top / 10.24}%`,
  width: `${width / 15.36}%`, height: `${height / 10.24}%`,
});

export function FarmSignInDesktopArt({ data, snapshot, busy, onToday, onMakeup, onPerfect, onClose, label, icon }: {
  data: SignInRewardPreviewData; snapshot: SignInSnapshot; busy: boolean;
  onToday: () => void; onMakeup: (day: number) => void; onPerfect: () => void; onClose: () => void;
  label: (item: string, grade?: string) => string; icon: (item: string, grade?: string) => ReactNode;
}) {
  const nextDay = snapshot.nextMakeupDay;
  const canMakeup = !busy && nextDay != null && snapshot.makeupClaimable && snapshot.nextMakeupRewardSupported !== false;
  return <section className="farm-signin-desktop-art" aria-label="30 日簽到桌機美術版">
    <img className="farm-signin-art-backdrop" src={signInPanelArt} alt="" width="1536" height="1024" />
    <button type="button" className="farm-signin-art-hotspot" aria-label="關閉簽到" style={pos(1423, 4, 107, 96)} onClick={onClose} />
    <ol className="farm-signin-art-list" aria-label="桌機每日獎勵">
      {data.daily.map(({ day, item, grade, quantity }) => {
        const madeUp = data.makeupDays.includes(day);
        const signed = data.signedDays.includes(day);
        const today = day === (snapshot.todayClaimDay ?? snapshot.cycleDay) && snapshot.todayClaimable;
        const makeup = day === nextDay && canMakeup;
        const row = Math.floor((day - 1) / 6);
        const reward = `${label(item, grade)} ×${quantity}`;
        return <li key={day} className="farm-signin-art-day" aria-label={`第 ${day} 天，${reward}`}
          style={pos(columnLefts[(day - 1) % 6], rowTops[row], 164, row > 1 && row < 4 ? 122 : 130)}>
          <span className="sr-only">第 {day} 天</span>
          {(signed || madeUp) && <FarmSignInDayBadge makeup={madeUp} />}
          <span className="farm-signin-art-cell-reward">
            {icon(item, grade)}<span>{reward}</span>
          </span>
          {!busy && !signed && !madeUp && (today || makeup) &&
            <button type="button" className="farm-signin-art-hotspot" aria-label={today ? `第 ${day} 天簽到` : `補簽第 ${day} 天`}
              onClick={today ? onToday : () => onMakeup(day)} />}
        </li>;
      })}
    </ol>
    <section className="farm-signin-art-progress" aria-label="簽到進度" style={pos(1166, 125, 323, 267)}>
      <strong>簽到進度</strong>
      <span>第 {data.cycleNumber} 期</span>
      <span>累積全勤 {data.completedCycles} 次</span>
      <span>剩餘補簽 {data.makeupCreditsAvailable} 次</span>
    </section>
    <section className="farm-signin-art-perfect" aria-label="桌機全勤獎勵" style={pos(1174, 595, 308, 195)}>
      <h3>{data.perfectCycleNumber ? `第 ${data.perfectCycleNumber} 期全勤獎勵` : "全勤獎勵"}</h3>
      <ul className="farm-signin-art-list">
        {fullAttendanceKeys.map(item => <li key={item} aria-label={`${label(item)} ×${data.perfect[item]}`}>
          {icon(item)}<span>{label(item)} ×{data.perfect[item]}</span>
        </li>)}
      </ul>
      <button type="button" disabled={busy || !snapshot.perfectAttendanceReady} onClick={onPerfect}>領取全勤獎勵</button>
    </section>
    <button type="button" className="farm-signin-art-hotspot" aria-label="簽到" style={pos(891, 856, 289, 132)}
      disabled={busy || !snapshot.todayClaimable} onClick={onToday} />
    <button type="button" className="farm-signin-art-hotspot" aria-label="補簽" style={pos(1189, 856, 318, 132)}
      disabled={!canMakeup} onClick={() => { if (nextDay != null) onMakeup(nextDay); }} />
    <output className="farm-signin-art-makeup-count" aria-label="剩餘補簽次數" aria-live="polite" style={pos(1412, 922, 67, 47)}>
      {data.makeupCreditsAvailable}
    </output>
  </section>;
}
