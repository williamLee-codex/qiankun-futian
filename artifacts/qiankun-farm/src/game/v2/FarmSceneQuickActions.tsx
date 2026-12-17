import { FARM_V2_QUICK_ACTION_GATES, type FarmV2QuickAction } from "./farmV2QuickActionPlan";
import type { Plot } from "../types";

export const FARM_V2_QUICK_ACTION_LABELS: Record<FarmV2QuickAction, string> = {
  harvest: "一鍵收成",
  sow: "一鍵播種",
  "harvest-sow": "一鍵收播",
  smart: "智慧收播",
};

const ORDER = Object.keys(FARM_V2_QUICK_ACTION_GATES) as FarmV2QuickAction[];

/**
 * Batch harvest for every field at once. Lands are harvested server-side in
 * land order, so the front row (2, 6) is covered by the same call as the back row.
 */
export function FarmSceneQuickActions(props: {
  plots: readonly Plot[];
  busy: boolean;
  onAction: (action: FarmV2QuickAction) => void;
}) {
  const mature = props.plots.filter((plot) => plot.unlocked && plot.state === "ready");
  if (mature.length === 0) return null;
  const available = ORDER.filter((action) =>
    props.plots.some((plot) => plot.id + 1 === FARM_V2_QUICK_ACTION_GATES[action] && plot.unlocked),
  );
  return (
    <div className="farm-v2-scene-quick-actions" role="group" aria-label="全田快捷操作">
      <output className="farm-v2-scene-quick-count" aria-live="polite">
        {mature.length === 1
          ? `${mature[0]!.id + 1} 田成熟`
          : `${mature.length} 田成熟`}
      </output>
      {available.map((action) => (
        <button
          key={action}
          type="button"
          disabled={props.busy}
          aria-label={`${FARM_V2_QUICK_ACTION_LABELS[action]}（全田）`}
          onClick={() => props.onAction(action)}
        >
          {FARM_V2_QUICK_ACTION_LABELS[action]}
        </button>
      ))}
    </div>
  );
}
