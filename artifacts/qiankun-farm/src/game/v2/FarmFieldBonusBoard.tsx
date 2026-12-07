import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { farmFieldBonusSummary } from "./farmFieldBonusSummary";
import type { WorkshopWarehouse } from "./workshopRuntime";
import type { Plot } from "../types";
import "./farmFieldBonusBoard.css";

function duration(ms: number) {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return `${h ? h + "小時" : ""}${m ? m + "分" : ""}${s ? s + "秒" : ""}` || "0分";
}

export function FarmFieldBonusBoard({open,onOpenChange,warehouse,plots,firstEntered,onReturnFocus}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  warehouse: WorkshopWarehouse;
  plots: readonly Plot[];
  firstEntered: number | null | undefined;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  const report = farmFieldBonusSummary(warehouse, plots, firstEntered, now);
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="farm-bonus-board" aria-describedby="farm-bonus-notes"
      onCloseAutoFocus={event => { event.preventDefault(); onReturnFocus(); }}>
      <DialogTitle>福田加成</DialogTitle>
      <dl className="farm-bonus-sources" aria-label="加成來源">
        <div><dt>守護大陣</dt><dd>{report.activeFormation ?? "未啟用"}{report.activeFormation && <small>成熟速度 +{report.growth}% · 收成 +{report.harvest}% · 售出金幣 +{report.coin}%</small>}</dd></div>
        <div><dt>展示盆栽</dt><dd>靈韻 +{report.lingyun} · 好友上限 +{report.extraFriends}<small>不影響成熟或收成</small></dd></div>
        <div><dt>新手加成</dt><dd>{report.newbie ? "收成 ×6（收成時仍有效才適用）" : "目前未生效"}</dd></div>
      </dl>
      <p className="farm-bonus-total"><strong>農田合計</strong><span>成熟速度 +{report.growth}% · 收成 +{report.harvest}%{report.newbie ? "，取整後 ×6" : ""}</span></p>
      <table className="farm-bonus-table" aria-label="六田原始和加成後數值">
        <thead><tr><th scope="col">農田</th><th scope="col">成熟時間<span>原始 → 加成後</span></th><th scope="col">滿田收成<span>原始 → 加成後</span></th></tr></thead>
        <tbody>{report.rows.map(row => <tr key={row.id}>
          <th scope="row">{row.name}{!row.unlocked && <small>未解鎖</small>}</th>
          <td>{duration(row.baseMs)} <span aria-hidden="true">→</span> <strong>{duration(row.nextMs)}</strong>{row.recordedMs != null && row.recordedMs !== row.nextMs && <small>本批 {duration(row.recordedMs)}</small>}</td>
          <td>{row.baseYield} <span aria-hidden="true">→</span> <strong>{row.currentYield}</strong> 株</td>
        </tr>)}</tbody>
      </table>
      <DialogDescription id="farm-bonus-notes">成熟時間以現在播種計算；已播的作物沿用原排程。滿田產量以目前加成估算，入庫量以收成當時為準。不含靈獸。</DialogDescription>
    </DialogContent>
  </Dialog>;
}
