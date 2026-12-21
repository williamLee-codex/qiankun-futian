import { useState } from "react";
import { reviewBadge, reviewTeamName, TEAM_NAME_REVIEW_NOTICE } from "./teamNameReview";

export type FarmTeamCreatePanelProps = {
  busy?: boolean;
  pending?: { name: string; badge: number };
  message?: string;
  onSubmit?: (input: { name: string; badge: number }) => void;
};

/** 建隊表單。名稱是否可用的最終判定在伺服器端。 */
export function FarmTeamCreatePanel({ busy = false, pending, message = "", onSubmit }: FarmTeamCreatePanelProps) {
  const [name, setName] = useState("");
  const [badge, setBadge] = useState(1);
  const activeBadge = pending?.badge ?? badge;
  const review = reviewTeamName(pending?.name ?? name);
  const ready = review.ok && reviewBadge(activeBadge) && Boolean(onSubmit) && !busy;
  const hint = review.ok ? "" : TEAM_NAME_REVIEW_NOTICE[review.reason];

  return (
    <div className="terrace664__panel">
      <h3 className="terrace664__title">建立隊伍</h3>
      <label className="terrace664__field">
        <span>隊名</span>
        <input
          type="text"
          value={pending?.name ?? name}
          readOnly={Boolean(pending)}
          onChange={event => setName(event.target.value)}
          autoComplete="off"
          style={{ minHeight: 44 }}
        />
      </label>
      <label className="terrace664__field">
        <span>徽章</span>
        <input
          type="number"
          min={1}
          max={24}
          value={activeBadge}
          readOnly={Boolean(pending)}
          onChange={event => setBadge(Number(event.target.value))}
          style={{ minHeight: 44 }}
        />
      </label>
      <div className="terrace664__actions">
        <button
          type="button"
          className="terrace664__primary"
          disabled={!ready}
          onClick={() => { if (review.ok) onSubmit?.({ name: review.name, badge: activeBadge }); }}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          {busy ? "建立中…" : pending ? "查回同一筆建隊" : "建立隊伍（88 金幣）"}
        </button>
      </div>
      <p className="terrace664__message" role="status">{message || hint}</p>
    </div>
  );
}
