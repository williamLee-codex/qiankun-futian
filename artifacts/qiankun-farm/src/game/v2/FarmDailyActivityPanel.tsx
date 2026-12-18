import { useCallback, useEffect, useRef, useState } from "react";
import { FarmTaskRewardArt } from "./FarmRecurringTasksPanel";
import type { DailyActivitySnapshot } from "./dailyActivityTypes";
export type { DailyActivitySnapshot } from "./dailyActivityTypes";

const specOrder=["buy_seeds_once","buy_5","plant_two_species","harvest_10","harvest_two_species","plant_5"];
function taskOrder(list:DailyActivitySnapshot["tasks"]) {
  // Match the artwork instructions when that assignment is present. Preserve the
  // authoritative order and actual tasks on differently assigned days.
  return list.length===6&&specOrder.every(id=>list.some(t=>t.id===id))
    ? specOrder.map(id=>list.find(t=>t.id===id)!) : list;
}
function rewardLabel(activity:number, text:string) {
  if (activity===30 && /^(?:10\s*金幣|金幣\s*[×x]\s*10)$/.test(text)) return "金幣 ×10";
  if (activity===60 && /^隨機黃[階級]盆栽\s*(?:[×x]\s*1)?$/.test(text)) return "隨機黃階盆栽 ×1";
  if (activity===100 && /^蘊靈砂\s*[×x]\s*1$/.test(text)) return "蘊靈砂 ×1";
  return text;
}
export function FarmDailyActivityPanel(props: {
  board?:boolean;
  read: () => Promise<DailyActivitySnapshot>;
  claim: (milestone: number) => Promise<DailyActivitySnapshot>;
  onReward: () => unknown;
  onSnapshot?: (snapshot: DailyActivitySnapshot) => void;
}) {
  const [snapshot, setSnapshot] = useState<DailyActivitySnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readRequired, setReadRequired] = useState(true);
  const [notice,setNotice]=useState("");
  const sequence = useRef(0);
  const claiming = useRef(false);
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    setBusy(true);
    try {
      const result = await props.read();
      if (current !== sequence.current) return;
      if (result.status !== "ready" || result.tasks.length !== 6) throw new Error("not_ready");
      setSnapshot(result);
      props.onSnapshot?.(result);
      setReadRequired(false);
      setError("");
      return result;
    } catch {
      if (current !== sequence.current) return;
      setReadRequired(true);
      setError("每日活躍資料暫時無法讀取，請重新讀取後再領獎");
    } finally { if (current === sequence.current) setBusy(false); }
  }, [props.read, props.onSnapshot]);
  useEffect(() => { void refresh(); return () => { sequence.current += 1; }; }, [refresh]);
  const claim = async (milestone: number) => {
    if (claiming.current || busy || readRequired || !snapshot?.milestones.some(tier => tier.activity === milestone && tier.eligible && !tier.claimed)) return;
    claiming.current = true;
    const current = ++sequence.current;
    setBusy(true);
    setNotice("");
    try {
      const result = await props.claim(milestone);
      if (current !== sequence.current) return;
      if (result.tasks?.length === 6) { setSnapshot(result); props.onSnapshot?.(result); }
      if (!["claimed", "already_claimed"].includes(result.status)) {
        setError(result.status === "recovery_required" ? "尚有未完成交易，請先在農田重試原交易，再領取獎勵" : result.status === "locked" ? "活躍度尚未達到這項獎勵門檻" : "獎勵尚未領取，請重新讀取後重試");
        return;
      }
      setError("");
      if (result.status === "claimed") {
        setNotice(milestone===60 ? "已取得隨機黃階盆栽券 ×1，請到乾坤寶囊使用。" : "獎勵已領取。");
        void Promise.resolve().then(() => props.onReward()).catch(() => undefined);
      }
    } catch {
      if (current !== sequence.current) return;
      setReadRequired(true);
      // An ambiguous response is reconciled by a read, never by another claim.
      const updated = await refresh();
      if (sequence.current !== current+1) return;
      if (!updated || updated.day !== snapshot.day) {
        setError("尚未確認領獎結果，請重新讀取；同一階段不會重複發獎");
      } else if (updated.milestones.some(tier => tier.activity === milestone && tier.claimed)) {
        setNotice("已確認這個階段的獎勵已領取。");
      } else {
        setError("目前未確認領取成功，請確認最新的每日任務狀態。");
      }
    } finally {
      claiming.current=false;
      if (current === sequence.current) setBusy(false);
    }
  };
  return <section className="farm-reward-task-daily" aria-label="每日任務">
    <h3>每日任務</h3>
    <p className="farm-task-daily-instructions">每日 05:00 更新六項任務，每項 20 活躍度；獎勵請自行領取</p>
    {snapshot && <>
      <div className="farm-task-daily-info">
        <span className="farm-task-daily-date"><time dateTime={snapshot.day}>{snapshot.day}</time><span>每日 05:00 更新</span></span>
        <span className="farm-task-daily-points">今日活躍度 <strong>{snapshot.points} / {snapshot.maximum}</strong></span>
      </div>
      <ul className="farm-reward-task-daily-list">
        {taskOrder(snapshot.tasks).map(task => <li key={task.id} data-complete={task.complete||undefined}>
          <span className="farm-task-daily-name">{task.label}</span>
          <span className="farm-task-daily-check" aria-label={task.complete?"已完成":"未完成"}>{task.complete?"✓":""}</span>
          <small className="farm-task-daily-progress"><span>{task.progress}/{task.target}</span><span className="farm-task-daily-points-earned">{task.complete ? " +20" : ""}</span></small>
        </li>)}
      </ul>
      <h4>三階段活躍獎勵</h4>
      <div aria-label="每日活躍獎勵" className="farm-reward-task-milestones">
        {[...snapshot.milestones].sort((a,b)=>a.activity-b.activity).map(milestone => {
          const state = milestone.claimed ? "claimed" : milestone.eligible ? "eligible" : "unmet";
          const label = state === "claimed" ? "已領取" : state === "eligible" ? (props.board?"可領取":"領取獎勵") : "未達成";
          return <article key={milestone.activity}>
            <span><FarmTaskRewardArt item={milestone.activity === 30 ? "coins" : milestone.activity === 60 ? "random_yellow_pot" : "spirit_sand"} />
              <span className="farm-task-milestone-copy">{milestone.activity} 活躍・{rewardLabel(milestone.activity,milestone.reward)}</span></span>
            <button type="button" data-claim-state={state} disabled={busy || readRequired || state !== "eligible"}
              aria-label={state === "eligible" ? "領取 " + milestone.activity + " 活躍獎勵" : milestone.activity + " 活躍獎勵" + label}
              onClick={() => void claim(milestone.activity)}>{label}</button>
          </article>;
        })}
      </div>
    </>}
    {busy && !snapshot && <p className="farm-task-daily-message" role="status">正在讀取每日活躍…</p>}
    {error && <p className="farm-task-daily-message" role="alert">{error}</p>}
    {!error && notice && <p className="farm-task-daily-message" role="status">{notice}</p>}
    <button className="farm-task-daily-refresh" type="button" disabled={busy} onClick={() => void refresh()}>重新讀取每日活躍</button>
  </section>;
}
