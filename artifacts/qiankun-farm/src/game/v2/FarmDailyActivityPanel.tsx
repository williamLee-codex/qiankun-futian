import { useCallback, useEffect, useRef, useState } from "react";

import { FarmTaskRewardArt } from "./FarmRecurringTasksPanel";
import type { DailyActivitySnapshot } from "./dailyActivityTypes";
export type { DailyActivitySnapshot } from "./dailyActivityTypes";


export function FarmDailyActivityPanel(props: {
  read: () => Promise<DailyActivitySnapshot>;
  claim: (milestone: number) => Promise<DailyActivitySnapshot>;
  onReward: () => unknown;
  onSnapshot?: (snapshot: DailyActivitySnapshot) => void;
}) {
  const [snapshot, setSnapshot] = useState<DailyActivitySnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    setBusy(true);
    try {
      const result = await props.read();
      if (current !== sequence.current) return;
      if (result.status !== "ready" || result.tasks.length !== 6) throw new Error("not_ready");
      setSnapshot(result);
      props.onSnapshot?.(result);
      setError("");
    } catch {
      if (current !== sequence.current) return;
      setSnapshot(null);
      setError("每日活躍資料暫時無法讀取，請重新讀取後再領獎");
    } finally { if (current === sequence.current) setBusy(false); }
  }, [props.read, props.onSnapshot]);
  useEffect(() => { void refresh(); return () => { sequence.current += 1; }; }, [refresh]);
  const claim = async (milestone: number) => {
    if (busy || !snapshot?.milestones.some(tier => tier.activity === milestone && tier.eligible && !tier.claimed)) return;
    const current = ++sequence.current;
    setBusy(true);
    try {
      const result = await props.claim(milestone);
      if (current !== sequence.current) return;
      if (result.tasks?.length === 6) { setSnapshot(result); props.onSnapshot?.(result); }
      if (!["claimed", "already_claimed"].includes(result.status)) {
        setError(result.status === "recovery_required" ? "尚有未完成交易，請先在農田重試原交易，再領取獎勵" : result.status === "locked" ? "活躍度尚未達到這項獎勵門檻" : "獎勵尚未領取，請重新讀取後重試");
        return;
      }
      setError("");
      if (result.status === "claimed") await props.onReward();
    } catch {
      if (current !== sequence.current) return;
      setSnapshot(null);
      setError("尚未確認領獎結果，請重新讀取；同一階段不會重複發獎");
    } finally { if (current === sequence.current) setBusy(false); }
  };
  return <section className="farm-reward-task-daily" aria-label="每日任務">
    <h3>每日任務</h3>
    <p>每日 05:00 更新六項任務，每項 20 活躍度；獎勵請自行領取</p>
    {snapshot && <>
      <p>{snapshot.day}・活躍度 <strong>{snapshot.points} / 120</strong></p>
      <ul className="farm-reward-task-daily-list">
        {snapshot.tasks.map(task => <li key={task.id}>
          <span>{task.label}</span><small>{task.progress}/{task.target} · {task.complete ? "完成 +20" : "未完成"}</small>
        </li>)}
      </ul>
      <h4>三階段活躍獎勵</h4>
      <div aria-label="每日活躍獎勵" className="farm-reward-task-milestones">
        {snapshot.milestones.map(milestone => {
          const state = milestone.claimed ? "claimed" : milestone.eligible ? "eligible" : "unmet";
          const label = state === "claimed" ? "已領取" : state === "eligible" ? "領取獎勵" : "未達成";
          return <article key={milestone.activity}>
            <span><FarmTaskRewardArt item={milestone.activity === 30 ? "coins" : milestone.activity === 60 ? "random_yellow_pot" : "spirit_sand"} />
              {milestone.activity} 活躍 · {milestone.reward}</span>
            <button type="button" data-claim-state={state} disabled={busy || state !== "eligible"}
              aria-label={state === "eligible" ? "領取 " + milestone.activity + " 活躍獎勵" : milestone.activity + " 活躍獎勵" + label}
              onClick={() => void claim(milestone.activity)}>{label}</button>
          </article>;
        })}
      </div>
    </>}
    {busy && !snapshot && <p role="status">正在讀取每日活躍…</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={() => void refresh()}>重新讀取每日活躍</button>
  </section>;
}
