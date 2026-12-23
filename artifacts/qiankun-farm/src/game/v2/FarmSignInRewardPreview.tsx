import type { ReactNode } from "react";
import "./farmSignInRewardPreview.css";

import type { SignInPerfectRewards, SignInRewardCell } from "../../signInBridge";

export type SignInRewardPreviewData = {
  cycleNumber: number;
  completedCycles: number;
  makeupCreditsAvailable: number;
  signedDays: number[];
  makeupDays: number[];
  daily: SignInRewardCell[];
  perfect: SignInPerfectRewards;
  perfectCycleNumber?: number;
};

const perfectKeys = ["coins", "crystals", "spirit_sand", "jade_marrow", "perfect_attendance_badge"] as const;

type Props = {
  data: SignInRewardPreviewData;
  rewardLabel: (item: string, grade?: string) => string;
  rewardIcon: (item: string, grade?: string) => ReactNode;
};

export function FarmSignInDayBadge({ makeup, decorative = false }: { makeup: boolean; decorative?: boolean }) {
  return <span className={makeup ? "farm-signin-mark makeup" : "farm-signin-mark"}
    role={decorative ? undefined : "img"} aria-hidden={decorative || undefined}
    aria-label={decorative ? undefined : makeup ? "已補簽" : "已簽到"}>
    {makeup ? "補" : <svg viewBox="0 0 16 16" fill="none" focusable="false" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
  </span>;
}

/** Isolated acceptance view, pending approved artwork and live API integration. */
export function FarmSignInRewardPreview({ data, rewardLabel, rewardIcon }: Props) {
  const signed = new Set(data.signedDays);
  const madeUp = new Set(data.makeupDays);
  return (
    <section className="farm-signin-reward-preview" aria-label="30 日簽到">
      <header>
        <span>第 {data.cycleNumber} 期</span>
        <span>累積全勤 {data.completedCycles} 次</span>
        <span>剩餘補簽 {data.makeupCreditsAvailable} 次</span>
      </header>
      <ol aria-label="每日獎勵" className="farm-signin-reward-preview__daily">
        {data.daily.map(({ day, item, quantity, grade }) => (
          <li key={day} aria-label={`第 ${day} 天，${rewardLabel(item, grade)} ×${quantity}`}>
            <span>{day}</span>
            <span aria-hidden="true">{rewardIcon(item, grade)}</span>
            <span>{item === "random_pot" && grade && <small className="farm-signin-pot-grade">{rewardLabel(item, grade).replace("隨機", "").replace("盆栽", "")}</small>}×{quantity}</span>
            {(madeUp.has(day) || signed.has(day)) && <FarmSignInDayBadge makeup={madeUp.has(day)} />}
          </li>
        ))}
      </ol>
      <aside aria-label="全勤獎勵">
        <h3>{data.perfectCycleNumber ? `第 ${data.perfectCycleNumber} 期全勤獎勵` : "全勤獎勵"}</h3>
        <ul>
          {perfectKeys.map((item) => (
            <li key={item} aria-label={`${rewardLabel(item)} ×${data.perfect[item]}`}>
              <span aria-hidden="true">{rewardIcon(item)}</span><span>×{data.perfect[item]}</span>
            </li>
          ))}
        </ul>
      </aside>
    </section>
  );
}
