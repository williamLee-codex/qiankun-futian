import type { ReactNode } from "react";
import "./farmSignInRewardPreview.css";

export type SignInRewardCell = {
  day: number;
  item: string;
  quantity: number;
  grade?: string;
};

export type SignInRewardPreviewData = {
  cycleNumber: number;
  completedCycles: number;
  makeupCreditsAvailable: number;
  signedDays: number[];
  makeupDays: number[];
  daily: SignInRewardCell[];
  perfect: Record<"coins" | "crystals" | "spirit_sand" | "jade_marrow" | "perfect_attendance_badge", number>;
  perfectCycleNumber?: number;
};

const perfectKeys = ["coins", "crystals", "spirit_sand", "jade_marrow", "perfect_attendance_badge"] as const;

type Props = {
  data: SignInRewardPreviewData;
  rewardLabel: (item: string, grade?: string) => string;
  rewardIcon: (item: string, grade?: string) => ReactNode;
};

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
            <span>×{quantity}</span>
            {madeUp.has(day) ? <span aria-label="已補簽">補</span>
              : signed.has(day) ? <span aria-label="已簽到">✓</span> : null}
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
