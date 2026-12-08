import "./farmRecurringTasks.css";
import { useId, useRef, useState } from "react";
import { Check, Coins, Leaf, Shield, Sprout, Zap } from "lucide-react";
import type { FarmRecurringTaskClaim, FarmRecurringTaskSnapshot, FarmTaskId, FarmTaskPeriod, FarmTaskRewardItem } from "./recurringTaskTypes";

const labels: Record<FarmTaskId, [string, string]> = {
  plant: ["播種", "播種 1 次"], harvest: ["收成", "本人收成 1 次"], trade: ["福田交易", "作物成功兌換 1 次"],
  all: ["全部完成", ""], visit: ["仙緣相會", "拜訪好友福田 10 次"], borrow: ["借運求福", "成功借運 5 次"],
  feed: ["靈獸相伴", "餵食靈獸 5 次"], talisman: ["靈符妙用", "使用功能符咒 3 次"],
  synthesize: ["靈植培育", "合成盆栽 1 次"], assist: ["仙友互助", "協助好友收成 10 次"],
};
const names: Record<FarmTaskRewardItem, string> = {
  coins: "金幣", farm_protection_1h: "農田 1 小時保護符", double_harvest: "收成雙倍符",
  instant_harvest: "靈田瞬收符", random_yellow_pot: "隨機黃級盆栽", spirit_sand: "蘊靈砂", jade_marrow: "九霄玉髓",
};
const icons = { coins: Coins, farm_protection_1h: Shield, double_harvest: Leaf, instant_harvest: Zap, random_yellow_pot: Sprout };
const allPeriods = ["daily", "weekly"] as const;

export function FarmRecurringTasksPanel({ snapshot, claim, onSnapshot, onRefresh, onReward }: {
  snapshot: FarmRecurringTaskSnapshot | null;
  claim: FarmRecurringTaskClaim;
  onSnapshot: (snapshot: FarmRecurringTaskSnapshot) => void;
  onRefresh: () => void;
  onReward?: () => Promise<unknown>;
}) {
  const id = useId();
  const [selectedPeriod, setPeriod] = useState<FarmTaskPeriod>("daily");
  const [claiming, setClaiming] = useState(false);
  const running = useRef(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [notice, setNotice] = useState("");
  const periods: readonly FarmTaskPeriod[] = snapshot?.weeklyLegacy ? ["daily"] : allPeriods;
  const period = periods.includes(selectedPeriod) ? selectedPeriod : "daily";
  const valid = snapshot && Array.isArray(snapshot.daily) && Array.isArray(snapshot.weekly) ? snapshot : null;

  async function submit(task: FarmTaskId) {
    if (!valid || running.current) return;
    running.current = true;
    setClaiming(true);
    try {
      const result = await claim(period, task, period === "daily" ? valid.dailyKey : valid.weeklyKey);
      onSnapshot(result);
      if (result.status === "claimed") {
        setNotice("獎勵已領取。");
        void onReward?.().catch(() => {});
      } else if (result.status === "already_claimed") setNotice("這項獎勵已領取。");
      else if (result.status === "period_changed") setNotice("任務週期已更新，請確認新的進度。");
      else if (result.status === "recovery_required") setNotice("有交易待確認，請先完成原交易再領取。");
      else if (result.status === "inventory_overflow") setNotice("獎勵尚未入庫，請確認可用庫存。");
      else setNotice("目前無法領取這項獎勵。");
    } catch {
      setNotice("目前無法確認領取結果，請先更新任務狀態。");
    } finally {
      running.current = false;
      setClaiming(false);
    }
  }

  return <section className="farm-recurring-panel">
    <div className="farm-recurring-tabs" role="tablist" aria-label="任務週期">
      {periods.map((p, index) => <button type="button" key={p} ref={(node) => { tabs.current[index] = node; }}
        id={id + p} role="tab" aria-selected={period === p} aria-controls={id + "-content"}
        tabIndex={period === p ? 0 : -1} onClick={() => setPeriod(p)}
        onKeyDown={(event) => {
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? periods.length - 1 : (index + periods.length + (event.key === "ArrowRight" ? 1 : -1)) % periods.length;
          setPeriod(periods[next]!);
          tabs.current[next]?.focus();
        }}>{p === "daily" ? "每日任務" : "每週任務"}</button>)}
    </div>
    <div role="tabpanel" id={id + "-content"} aria-labelledby={id + period}>
      <p className="farm-recurring-reset">{period === "daily" ? "每天 05:00 更新・每日最多 15 金幣" : "每週一 05:00 更新"}</p>
      {!valid ? <p>目前沒有任務資料。</p> : <ul className="farm-recurring-list">
        {valid[period].map(t => {
          const [label, detail] = labels[t.id];
          const material = t.reward.item === "spirit_sand" || t.reward.item === "jade_marrow";
          const Icon = icons[t.reward.item as keyof typeof icons];
          return <li key={t.id}>
            <div className="farm-recurring-detail">
              <strong>{t.complete && <Check size={15} aria-label="已完成" />}{label}</strong>
              <small>{t.id === "all" ? `完成本${period === "daily" ? "日" : "週"}所有任務` : detail}{t.id === "all" && !t.available && "（待靈符妙用開放）"}</small>
            </div>
            <span className="farm-recurring-count">{t.available || t.id === "all" ? `${t.progress} / ${t.target}` : "功能尚未開放"}</span>
            <span className="farm-recurring-reward" title={names[t.reward.item]}>
              {material ? <img alt="" src={`${import.meta.env.BASE_URL}images/farm/items/${names[t.reward.item]}.png`} /> : Icon ? <Icon size={18} aria-hidden="true" /> : null}
              <span>{names[t.reward.item]} ×{t.reward.quantity}</span>
            </span>
            <button className="farm-recurring-claim" type="button" disabled={claiming || !t.eligible}
              aria-label={t.eligible ? `領取${label}獎勵` : undefined}
              onClick={() => void submit(t.id)}>{t.claimed ? "已領取" : !t.available ? "尚未開放" : "領取"}</button>
          </li>;
        })}
      </ul>}
    </div>
    <footer className="farm-recurring-foot">
      <span role="status">{notice}</span>
      <button type="button" disabled={claiming} onClick={onRefresh}>更新任務</button>
    </footer>
  </section>;
}
