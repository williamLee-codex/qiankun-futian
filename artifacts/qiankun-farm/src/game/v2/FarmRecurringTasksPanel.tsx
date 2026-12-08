import "./farmRecurringTasks.css";
import { useRef, useState } from "react";
import { Check } from "lucide-react";
import type { FarmRecurringTaskClaim, FarmRecurringTaskSnapshot, FarmTaskId, FarmTaskRewardItem } from "./recurringTaskTypes";

const labels = {
  visit: ["仙緣相會", "拜訪好友福田"], borrow: ["借運求福", "借運"],
  feed: ["靈獸相伴", "餵食靈獸"], talisman: ["靈符妙用", "使用功能符咒"],
  synthesize: ["靈植培育", "合成盆栽"], assist: ["仙友互助", "協助好友收成"],
  all: ["每週全完成", "完成全部六項"],
} as const;
const rewards: Record<FarmTaskRewardItem, [string, string]> = {
  coins: ["金幣", "reward-coins.webp"], farm_protection_1h: ["農田1小時保護符", "farm-protection-1h.webp"],
  double_harvest: ["收成雙倍符", "double-harvest.webp"], instant_harvest: ["靈田瞬收符", "instant-harvest.webp"],
  random_yellow_pot: ["隨機黃級盆栽", "random-yellow-pot.webp"], spirit_sand: ["蘊靈砂", "spirit-sand.webp"],
  jade_marrow: ["九霄玉髓", "jade-marrow.webp"],
};
export function FarmTaskRewardArt({ item }: { item: FarmTaskRewardItem }) {
  return <img className="farm-reward-task-icon" src={`${import.meta.env.BASE_URL}images/farm/items/${rewards[item][1]}`}
    alt="" width={30} height={30} draggable={false} />;
}

export function FarmRecurringTasksPanel({ snapshot, claim, onSnapshot, onRefresh, onReward }: {
  snapshot: FarmRecurringTaskSnapshot | null;
  claim: FarmRecurringTaskClaim;
  onSnapshot: (snapshot: FarmRecurringTaskSnapshot) => void;
  onRefresh: () => void;
  onReward?: () => Promise<unknown>;
}) {
  const [claiming, setClaiming] = useState(false);
  const running = useRef(false);
  const [notice, setNotice] = useState("");
  const rows = snapshot?.weekly?.filter(t => Object.hasOwn(labels,t.id)) ?? [];
  const ordered = [...rows.filter(t => t.id !== "all"), ...rows.filter(t => t.id === "all")];
  const claimOpen = snapshot?.weeklyClaimOpen ?? (snapshot?.weeklyLegacy === false);
  async function submit(task: FarmTaskId) {
    if (!snapshot?.weeklyKey || !claimOpen || running.current || !rows.some(t => t.id === task && t.eligible && !t.claimed)) return;
    running.current = true;
    setClaiming(true);
    try {
      const result = await claim("weekly", task, snapshot.weeklyKey);
      if (Array.isArray(result.weekly) && result.weekly.length) onSnapshot(result);
      else onRefresh();
      if (result.status === "claimed") {
        setNotice("獎勵已領取。");
        void onReward?.().catch(() => {});
      } else if (result.status === "already_claimed") setNotice("這份獎勵已領取。");
      else if (result.status === "period_changed") setNotice("週期已更新，請確認新的進度。");
      else if (result.status === "recovery_required") setNotice("結果仍待確認，請重新讀取任務。");
      else if (result.status === "inventory_overflow") setNotice("獎勵未入庫，請先確認庫存容量。");
      else setNotice("目前無法領取這份獎勵。");
    } catch {
      setNotice("目前無法確認領取結果，請重新讀取任務。");
    } finally {
      running.current = false;
      setClaiming(false);
    }
  }

  return <section className="farm-recurring-panel" aria-label="每週任務">
    <h3>每週任務</h3>
    <p className="farm-recurring-reset">每週一 05:00 更新</p>
    {ordered.length > 0 && !claimOpen && <p className="farm-recurring-reset">本週進度已顯示，新版獎勵將於開放後可領。</p>}
    {!ordered.length ? <p role="status">暫時無法讀取每週進度，請重新讀取。</p> : <ul className="farm-recurring-list">
      {ordered.map(t => {
        const [label, detail] = labels[t.id as keyof typeof labels];
        const action = t.claimed ? "已領取" : !claimOpen || !t.available ? "尚未開放" : t.eligible ? "領取" : "未達成";
        return <li key={t.id} data-final={t.id === "all" || undefined}>
          <div className="farm-recurring-detail">
            <strong>{t.complete && <Check size={15} aria-label="已完成" />}{label}</strong>
            <small>{detail} · <span className="farm-recurring-count" aria-label={`完成 ${t.progress}／${t.target}`}>{t.progress}/{t.target}</span></small>
          </div>
          <span className="farm-recurring-reward" title={rewards[t.reward.item][0]}>
            <FarmTaskRewardArt item={t.reward.item} /><span>{rewards[t.reward.item][0]} ×{t.reward.quantity}</span>
          </span>
          <button className="farm-recurring-claim" type="button" disabled={claiming || !claimOpen || !t.eligible || t.claimed}
            aria-label={action === "領取" ? `領取${label}獎勵` : undefined} onClick={() => void submit(t.id)}>{action}</button>
        </li>;
      })}
    </ul>}
    <footer className="farm-recurring-foot">
      <span role="status">{notice}</span>
      <button type="button" disabled={claiming} onClick={onRefresh}>重新讀取</button>
    </footer>
  </section>;
}
