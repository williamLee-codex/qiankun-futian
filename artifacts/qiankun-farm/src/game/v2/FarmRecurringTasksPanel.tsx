import "./farmRecurringTasks.css";
import { useRef, useState } from "react";
import { Check } from "lucide-react";
import type { FarmRecurringTask, FarmRecurringTaskClaim, FarmRecurringTaskSnapshot, FarmTaskId, FarmTaskRewardItem } from "./recurringTaskTypes";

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
const weeklySlots = ["visit","borrow","feed","talisman","synthesize","assist","all"] as const;
const compactRewards:Record<FarmTaskRewardItem,string> = {
  coins:"金幣",farm_protection_1h:"護田符",double_harvest:"雙倍符",instant_harvest:"瞬收符",
  random_yellow_pot:"黃階盆栽",spirit_sand:"蘊靈砂",jade_marrow:"九霄玉髓",
};
function weekPeriod(key:string|undefined) {
  if(!key || !/^\d{4}-\d{2}-\d{2}$/.test(key))return "";
  const start=new Date(key+"T00:00:00Z");
  if(!Number.isFinite(start.getTime())||start.toISOString().slice(0,10)!==key)return "";
  const end=new Date(start.getTime()+7*86400000);
  const mmdd=(d:Date)=>d.toISOString().slice(5,10).replace("-","/");
  return `${mmdd(start)} 05:00－${mmdd(end)} 05:00`;
}
export function FarmTaskRewardArt({ item }: { item: FarmTaskRewardItem }) {
  return <img className="farm-reward-task-icon" src={`${import.meta.env.BASE_URL}images/farm/items/${rewards[item][1]}`}
    alt="" width={30} height={30} draggable={false} />;
}

export function FarmRecurringTasksPanel({ snapshot, claim, onSnapshot, onRefresh, onReward, onInvalidate, board }: {
  board?:boolean;
  snapshot: FarmRecurringTaskSnapshot | null;
  claim: FarmRecurringTaskClaim;
  onSnapshot: (snapshot: FarmRecurringTaskSnapshot) => void;
  onRefresh: () => void;
  onReward?: () => Promise<unknown>;
  onInvalidate?: () => void;
}) {
  const [claiming, setClaiming] = useState(false);
  const running = useRef(false);
  const [notice, setNotice] = useState("");
  const rows = snapshot?.weekly?.filter(t => Object.hasOwn(labels,t.id)) ?? [];
  const ordered = board ? weeklySlots.map(id=>({id,row:rows.find(t=>t.id===id)}))
    : [...rows.filter(t => t.id !== "all"), ...rows.filter(t => t.id === "all")].map(row=>({id:row.id,row}));
  const claimOpen = snapshot?.weeklyClaimOpen ?? (snapshot?.weeklyLegacy === false);
  async function submit(task: FarmTaskId) {
    if (!snapshot?.weeklyKey || !claimOpen || running.current || !rows.some(t => t.id === task && t.available && t.eligible && !t.claimed)) return;
    running.current = true;
    setClaiming(true);
    try {
      const result = await claim("weekly", task, snapshot.weeklyKey);
      if (Array.isArray(result.weekly) && result.weekly.length) onSnapshot(result);
      else {onInvalidate?.();onRefresh();}
      if (result.status === "claimed") {
        setNotice("獎勵已領取。");
        void onReward?.().catch(() => {});
      } else if (result.status === "already_claimed") setNotice("這份獎勵已領取。");
      else if (result.status === "period_changed") setNotice("週期已更新，請確認新的進度。");
      else if (result.status === "recovery_required") setNotice("結果仍待確認，請重新讀取任務。");
      else if (result.status === "inventory_overflow") setNotice("獎勵未入庫，請先確認庫存容量。");
      else setNotice("目前無法領取這份獎勵。");
    } catch {
      onInvalidate?.();
      setNotice("目前無法確認領取結果，請重新讀取任務。");
    } finally {
      running.current = false;
      setClaiming(false);
    }
  }

  function weeklyRow(id:FarmTaskId,t:FarmRecurringTask|undefined) {
    const [label, detail] = labels[id as keyof typeof labels];
    const reward=t?.reward&&Object.hasOwn(rewards,t.reward.item)?t.reward:null;
    const action = t?.claimed ? "已領取" : !t || !claimOpen || !t.available ? (board?"未開放":"尚未開放") : t.eligible ? (board?"可領取":"領取") : "未達成";
    const canClaim=!!reward&&!!t?.available&&!!claimOpen&&!!t.eligible&&!t.claimed;
    const state=t?.claimed?"claimed":canClaim?"eligible":t?.available&&claimOpen?"unmet":"unavailable";
    return <li key={id} data-final={id === "all" || undefined} data-task-id={id}>
      <div className="farm-recurring-detail">
        <strong>{t?.complete && <Check size={15} aria-label="已完成" />}{label}</strong>
        <small>{detail}{board&&t&&id!=="all"?`${t.target}次`:""} · <span className="farm-recurring-count" aria-label={t?`完成 ${t.progress}／${t.target}`:undefined}>{t?`${t.progress}/${t.target}`:"—"}</span></small>
      </div>
      {reward ? <span className="farm-recurring-reward" title={rewards[reward.item][0]}>
        <FarmTaskRewardArt item={reward.item} />
        <span className="farm-task-week-full">{rewards[reward.item][0]} ×{reward.quantity}</span>
        {board && <span className="farm-task-week-compact" aria-hidden="true"><span>{compactRewards[reward.item]}</span><span>{reward.item==="farm_protection_1h"?"1小時":""}×{reward.quantity}</span></span>}
      </span>:<span className="farm-recurring-reward" aria-hidden="true"/>}
      <button className="farm-recurring-claim" type="button" data-claim-state={state} disabled={claiming || !canClaim}
        aria-label={canClaim ? `領取${label}獎勵` : undefined} onClick={() => void submit(id)}>{action}</button>
    </li>;
  }
  const period=weekPeriod(snapshot?.weeklyKey);
  return <section className="farm-recurring-panel" aria-label="每週任務">
    <h3>每週任務</h3>
    <p className="farm-recurring-reset">{period && <span>{period}</span>}<span>每週一 05:00 更新</span></p>
    {rows.length > 0 && !claimOpen && !board && <p>本週進度已顯示，新版獎勵將於開放後可領。</p>}
    {!ordered.length ? <p role="status">暫時無法讀取每週進度，請重新讀取。</p> : <ul className="farm-recurring-list">
      {ordered.map(({id,row})=>weeklyRow(id,row))}
    </ul>}
    <footer className="farm-recurring-foot">
      <span role="status">{notice || (board && !rows.length ? "尚未讀取到每週進度" : "")}</span>
      <button type="button" className="farm-task-weekly-refresh" disabled={claiming} onClick={onRefresh}>重新讀取</button>
    </footer>
  </section>;
}
