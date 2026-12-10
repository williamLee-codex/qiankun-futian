import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { farmFieldBonusSummary } from "./farmFieldBonusSummary";
import { readFarmFieldBonusSources } from "./farmFieldBonusSources";
import { FarmV2ApiError } from "./farmV2ApiClient";
import { FARM_V2_LANDS } from "./canonicalLandData";
import type { FarmActiveTalismanEffects } from "./treasureBagInventory";
import type { WorkshopWarehouse } from "./workshopRuntime";
import type { Plot } from "../types";
import "./farmFieldBonusBoard.css";

function duration(ms: number) {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return `${h ? h + "小時" : ""}${m ? m + "分" : ""}${s ? s + "秒" : ""}` || "0分";
}

const taipeiDeadline = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

export function FarmFieldBonusBoard({
  open,onOpenChange,warehouse,plots,firstEntered,additiveHarvest = false,additivePlanterGrowth = false,onReturnFocus,
  activeTalismans, fieldBonusSources, readBonusSources,
}: {
  open: boolean;
  additiveHarvest?: boolean;
  additivePlanterGrowth?: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  warehouse: WorkshopWarehouse;
  plots: readonly Plot[];
  firstEntered: number | null | undefined;
  activeTalismans?: FarmActiveTalismanEffects;
  fieldBonusSources?: unknown;
  readBonusSources?: () => Promise<{fieldBonusSources?: unknown}>;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  const [remote, setRemote] = useState<{ value: unknown }>();
  useEffect(() => {
    setRemote(undefined);
    if (!open || !readBonusSources) return;
    let active = true;
    void readBonusSources().then(
      response => { if (active) setRemote({ value: response?.fieldBonusSources }); },
      error => {
        if (active && !(error instanceof FarmV2ApiError && error.status === 404)) {
          setRemote({ value: undefined });
        }
      },
    );
    return () => { active = false; };
  }, [open, readBonusSources]);
  const { friendship, activities } = readFarmFieldBonusSources(remote ? remote.value : fieldBonusSources, now);
  const protectionUntil = activeTalismans?.protectionExpiresAt ? Date.parse(activeTalismans.protectionExpiresAt) : 0;
  const protectionActive = Number.isFinite(protectionUntil) && protectionUntil > now;
  const activeDoubleLands = activeTalismans?.doubleLandIds;
  const doubleLands = Array.isArray(activeDoubleLands)
    ? FARM_V2_LANDS.filter(land => land.id <= 5 && activeDoubleLands.includes(land.id)) : [];
  const friendEffects = additiveHarvest ? friendship?.effects : undefined;
  const report = farmFieldBonusSummary(warehouse,plots,firstEntered,now,additiveHarvest,friendEffects,additivePlanterGrowth);
  const additionalApplied = Boolean((friendship?.effects && !friendEffects) || activities.some(event=>event.effects));
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="farm-bonus-board" aria-describedby="farm-bonus-notes"
      onCloseAutoFocus={event => { event.preventDefault(); onReturnFocus(); }}>
      <DialogTitle>福田加成</DialogTitle>
      <dl className="farm-bonus-sources" aria-label="加成來源">
        <div><dt>守護大陣</dt><dd>{report.activeFormation ?? "未啟用"}{report.activeFormation && <small>成熟速度 +{report.growth}% · 收成 +{report.harvest}% · 售出金幣 +{report.coin}%</small>}</dd></div>
        <div><dt>展示盆栽</dt><dd>靈韻 +{report.lingyun} · 好友上限 +{report.extraFriends}<small>{additiveHarvest ? "增產以播種時的盆栽為準" : "不影響成熟或收成"}</small></dd></div>
        <div><dt>新手加成</dt><dd>{report.newbie ? (additiveHarvest ? "原始產量＋500%" : "收成 ×6（收成時仍有效才適用）") : "目前未生效"}</dd></div>
        <div><dt>活動加成</dt><dd>{activities.length ? <>
          {activities.slice(0, 2).map(event => <div className="farm-bonus-event" key={event.id}>
            <span className="farm-bonus-event-name" title={event.title}>{event.title}</span>
            <small>{event.effects
              ? `生長 +${event.effects.growthPercent}% · 收成 +${event.effects.harvestPercent}%`
              : "尚無已確認加成"} · 至 {taipeiDeadline.format(event.endsAt)}</small>
          </div>)}
          {activities.length > 2 && <small>另有 {activities.length - 2} 項活動，請見公告或站內信。</small>}
        </> : "目前未生效"}</dd></div>
        <div><dt>好友加成</dt><dd>{friendship ? <>
          <span>{friendship.count} 位有效好友</span>
          <small>{friendship.effects
            ? `六田生長速度 +${friendship.effects.growthPercent}% · 收成 +${friendship.effects.harvestPercent}%`
            : "目前未生效"}</small>
        </> : "目前未生效"}</dd></div>
        <div><dt>符咒加成</dt><dd>{protectionActive || doubleLands.length ? <>
          {protectionActive && <div>保護符：全田保護，剩 {duration(protectionUntil - now)}</div>}
          {doubleLands.length > 0 && <>
            <div>雙倍符：額外給原始數量一次</div>
            <small>作用田：{doubleLands.map(land => land.landName).join("、")}</small>
          </>}
        </> : "目前未生效"}</dd></div>
      </dl>
      <p className="farm-bonus-total"><strong>{additionalApplied ? "既有合計" : additiveHarvest ? "通用加成" : "農田合計"}</strong><span>成熟速度 +{report.growth+(friendEffects?.growthPercent??0)}% · 收成 +{report.harvest+(friendEffects?.harvestPercent??0)}%{report.newbie ? (additiveHarvest ? "，另加新手 +500%" : "，取整後 ×6") : ""}</span></p>
      <table className="farm-bonus-table" aria-label="六田原始和加成後數值">
        <thead><tr><th scope="col">農田</th><th scope="col">成熟時間<span>原始 → 加成後</span></th><th scope="col">滿田收成<span>原始 → 加成後</span></th></tr></thead>
        <tbody>{report.rows.map(row => <tr key={row.id}>
          <th scope="row">{row.name}{!row.unlocked && <small>未解鎖</small>}</th>
          <td>{duration(row.baseMs)} <span aria-hidden="true">→</span> <strong>{duration(row.nextMs)}</strong>{row.recordedMs != null && row.recordedMs !== row.nextMs && <small>本批 {duration(row.recordedMs)}</small>}</td>
          <td>{row.baseYield} <span aria-hidden="true">→</span> <strong>{row.currentYield}</strong> 株{additiveHarvest && row.carry > 0 && <small>本田餘額 {(row.carry / 100).toFixed(2)} 株</small>}</td>
        </tr>)}</tbody>
      </table>
      <DialogDescription id="farm-bonus-notes">成熟時間以現在播種計算；已播的作物沿用原排程。滿田產量為估算，不含靈獸。{additiveHarvest ? "整株先入庫，不足一株留在同一田，下次收成一起算。" : "入庫量以收成當時為準。"}{friendEffects && "好友數按播種時留存。"}{additionalApplied && "新增來源未併入估算。"}</DialogDescription>
    </DialogContent>
  </Dialog>;
}
