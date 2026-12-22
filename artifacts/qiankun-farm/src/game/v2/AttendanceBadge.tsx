import { attendanceBadge, starRows, starSequence, STARS_PER_ROW } from "./attendanceBadgeRules";

type Props = {
  cumulative: number | null | undefined;
  size?: number;
  showCount?: boolean;
};

/**
 * 徽章與星星。星星固定排在徽章上方、水平置中，且預留空間，
 * 因此無星時版面不會跳動，星星也不會壓到徽章。
 */
export function AttendanceBadge({ cumulative, size = 72, showCount = true }: Props) {
  const state = attendanceBadge(cumulative);
  const base = `${import.meta.env.BASE_URL ?? "/"}images/farm/badges/`;
  const rows = starRows(starSequence(state));
  const rowHeight = Math.max(10, Math.round(size * 0.2));
  const starSize = Math.round(rowHeight * 0.92);
  const label = state
    ? `全勤徽章 ${state.tier}，累積 ${state.cumulative} 次${state.redStars ? `，紅星 ${state.redStars}` : ""}${state.goldStars ? `，金星 ${state.goldStars}` : ""}`
    : "尚未完成首次全勤";

  return (
    <div className="attendance-badge" role="img" aria-label={label} data-tier={state?.tier ?? "none"}>
      <div
        className="attendance-badge__stars"
        style={{ minHeight: rowHeight * 2, gap: Math.round(starSize * 0.14) }}
        aria-hidden="true"
      >
        {rows.map((row, index) => (
          <div key={index} className="attendance-badge__row" style={{ gap: Math.round(starSize * 0.14) }}>
            {row.map((kind, starIndex) => (
              <img
                key={starIndex}
                className="attendance-badge__star"
                src={`${base}${kind === "red" ? "star_red.webp" : "star_gold.webp"}`}
                alt=""
                draggable={false}
                style={{ width: starSize, height: starSize }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="attendance-badge__art" style={{ width: size, height: size }}>
        {state ? (
          <img src={base + state.image} alt="" draggable={false} />
        ) : (
          <span className="attendance-badge__empty" aria-hidden="true">—</span>
        )}
      </div>
      {showCount && (
        <span className="attendance-badge__count">
          {state ? `累積全勤 ${state.cumulative} 次${state.capped ? "（外觀上限 99）" : ""}` : "尚未完成首次全勤"}
        </span>
      )}
    </div>
  );
}

export { STARS_PER_ROW };
