import type {FarmHarvestCarryOverview} from "./farmHarvestCarryOverview";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { activeFarmSpirit, confirmedFarmSpiritBorrowProtection, spiritRate, type FarmSpiritOverview } from "./farmSpiritOverview";
import { farmFieldBonusSummary, farmGrowthSpeedTotal, farmHarvestBonusTotal } from "./farmFieldBonusSummary";
import { readFarmFieldBonusSources } from "./farmFieldBonusSources";
import { FarmV2ApiError } from "./farmV2ApiClient";
import { FARM_V2_LANDS } from "./canonicalLandData";
import type { FarmActiveTalismanEffects } from "./treasureBagInventory";
import type { WorkshopWarehouse } from "./workshopRuntime";
import type { Plot } from "../types";
import "./farmFieldBonusBoard.css";
import {FarmFieldBonusArtwork,FarmFieldBonusImage} from "./FarmFieldBonusArtwork";

function duration(ms: number) {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return `${h ? h + "小時" : ""}${m ? m + "分" : ""}${s ? s + "秒" : ""}` || "0分";
}

const taipeiDeadline = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

export function FarmFieldBonusBoard({
  open,onOpenChange,warehouse,plots,firstEntered,onReturnFocus,spiritOverview,
  activeTalismans, fieldBonusSources, readBonusSources, harvestCarryOverview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  warehouse: WorkshopWarehouse;
  plots: readonly Plot[];
  firstEntered: number | null | undefined;
  spiritOverview?: FarmSpiritOverview | null;
  activeTalismans?: FarmActiveTalismanEffects;
  fieldBonusSources?: unknown;
  harvestCarryOverview?:FarmHarvestCarryOverview|null;
  readBonusSources?: () => Promise<{fieldBonusSources?: unknown}>;
}) {
  const [now, setNow] = useState(Date.now);
  const [artReady,setArtReady]=useState(false);
  const [detail,setDetail]=useState<string|null>(null);
  useEffect(()=>{if(!open)setDetail(null);},[open]);

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  const [remote, setRemote] = useState<{ value: unknown; failed?: boolean }>();
  useEffect(() => {
    setRemote(undefined);
    if (!open || !readBonusSources) return;
    let active = true;
    void readBonusSources().then(
      response => { if (active) setRemote({ value: response?.fieldBonusSources }); },
      error => {
        if (active && !(error instanceof FarmV2ApiError && error.status === 404)) {
          setRemote({ value: undefined, failed: true });
        }
      },
    );
    return () => { active = false; };
  }, [open, readBonusSources]);
  const newBatches=harvestCarryOverview?.active===true;
  const report = farmFieldBonusSummary(warehouse, plots, firstEntered, now);
  const { friendship, activities } = readFarmFieldBonusSources(remote ? remote.value : fieldBonusSources, now);
  const protectionUntil = activeTalismans?.protectionExpiresAt ? Date.parse(activeTalismans.protectionExpiresAt) : 0;
  const protectionActive = Number.isFinite(protectionUntil) && protectionUntil > now;
  const activeDoubleLands = activeTalismans?.doubleLandIds;
  const doubleLands = Array.isArray(activeDoubleLands)
    ? FARM_V2_LANDS.filter(land => land.id <= 5 && activeDoubleLands.includes(land.id)) : [];
  const additionalApplied = Boolean(friendship?.effects || activities.some(event => event.effects));
  const spirit = activeFarmSpirit(spiritOverview, now);
  const rate = spiritOverview?.fixedYieldEnabled ? spiritRate(spirit?.id) : 0;
  const estimateFor = (id: number) => {
    const position = plots.find(p => p.id + 1 === id);
    const detail = rate && position ? spiritOverview?.fields.find(f => f.id === id &&
      f.percent === rate && f.estimate !== null && f.cropAt === position.plantedAt) : null;
    return detail || null;
  };
  const rows=report.rows.map(row=>{
    const carry=harvestCarryOverview?.fields.find(cell=>cell.id===row.id);
    const nextMs=carry?.nextMs??row.nextMs;
    const plants=carry?.exactPlants;
    const estimate=plants===undefined?estimateFor(row.id)?.estimate??row.currentYield:plants/100;
    return {...row,carry,nextMs,estimate,baseTime:duration(row.baseMs),nextTime:duration(nextMs)};
  });
  const art=artReady&&detail===null;
  const notes=[
    "已播田沿用原排程",
    newBatches?"估算產量，餘額留同一田":"估算產量，以入庫為準",
    additionalApplied?"新增來源未併入估算":newBatches?"同類加成依現行規則相加":"各來源說明可點圖卡",
  ];
  const cards=[
    {label:"守護大陣",short:"大陣",status:report.activeFormation?"已啟用":"未啟用"},
    {label:"靈獸加成",short:"靈獸",status:spirit?"已上陣":"未上陣"},
    {label:"展示盆栽",short:"盆栽",status:`靈韻+${report.lingyun}`},
    {label:"現有種植排程",short:"排程",status:"照原排程"},
    {label:"新手加成",short:"新手",status:report.newbie?"生效中":"未生效"},
    {label:"好友加成",short:"好友",status:friendship?`${friendship.count}位`:remote?.failed?"待確認":"未生效"},
    {label:"符咒加成",short:"符咒",status:protectionActive||doubleLands.length>0?"生效中":"未生效"},
    {label:"活動加成",short:"活動",status:activities.length?`${activities.length}項`:"未生效"},
  ];
  const total={
    yield:farmHarvestBonusTotal(rows,newBatches,additionalApplied||report.newbie||rate>0?null:report.harvest),
    time:farmGrowthSpeedTotal(rows,newBatches,additionalApplied?null:report.growth),
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className={art?"farm-bonus-board farm-bonus-art-board":detail?"farm-bonus-board farm-bonus-live-detail":"farm-bonus-board"}
      aria-describedby={art?"farm-bonus-art-notes":"farm-bonus-notes"}
      onCloseAutoFocus={event => { event.preventDefault(); onReturnFocus(); }}>
      <DialogTitle className={art?"sr-only":undefined}>福田加成</DialogTitle>
      <FarmFieldBonusImage ready={art} onLoad={()=>setArtReady(true)} onError={()=>setArtReady(false)}/>
      {art?<FarmFieldBonusArtwork cards={cards} rows={rows} total={total} notes={notes} onDetails={setDetail}/>:<>
      {artReady&&detail!==null&&<button type="button" className="farm-bonus-return" onClick={()=>setDetail(null)}>返回加成儀錶板</button>}
      <dl className="farm-bonus-sources" aria-label="加成來源">
        <div hidden={detail!==null&&detail!=="守護大陣"}><dt>守護大陣</dt><dd>{report.activeFormation ?? "未啟用"}{report.activeFormation && <small>成熟速度 +{report.growth}% · 收成 +{report.harvest}% · 售出金幣 +{report.coin}%</small>}</dd></div>
        <div hidden={detail!==null&&detail!=="展示盆栽"}><dt>展示盆栽</dt><dd>靈韻 +{report.lingyun} · 好友上限 +{report.extraFriends}<small>{newBatches?"適用田別的加成列於下方":"不影響目前新播種的成熟或收成"}</small></dd></div>
        <div hidden={detail!==null&&detail!=="靈獸加成"}><dt>靈獸加成</dt><dd>{!spiritOverview ? "尚無已確認的靈獸加成" :
          !spirit ? "目前沒有靈獸上陣" :
          rate ? <>{spirit.id}・前五田收成 +{rate}%<small>第六田不適用</small></> :
          spirit.id === "辟邪狻猊" ? (confirmedFarmSpiritBorrowProtection(spiritOverview, now)
            ? "辟邪狻猊・借運減損 30%，不增加產量" : "辟邪狻猊・借運減損未確認") :
          <>{spirit.id}・{spiritRate(spirit.id) ? "固定增產尚未啟用" : "不增加田地產量"}</>}</dd></div>
        <div hidden={detail!==null&&detail!=="新手加成"}><dt>新手加成</dt><dd>{report.newbie ? (newBatches?"原始收成 +500%（收成時仍有效才適用）":"收成 ×6（收成時仍有效才適用）") : "目前未生效"}</dd></div>
        <div hidden={detail!==null&&detail!=="活動加成"}><dt>活動加成</dt><dd>{activities.length ? <>
          {activities.slice(0, 2).map(event => <div className="farm-bonus-event" key={event.id}>
            <span className="farm-bonus-event-name" title={event.title}>{event.title}</span>
            <small>{event.effects
              ? `生長 +${event.effects.growthPercent}% · 收成 +${event.effects.harvestPercent}%`
              : "尚無已確認加成"} · 至 {taipeiDeadline.format(event.endsAt)}</small>
          </div>)}
          {activities.length > 2 && <small>另有 {activities.length - 2} 項活動，請見公告或站內信。</small>}
        </> : "目前未生效"}</dd></div>
        <div hidden={detail!==null&&detail!=="好友加成"}><dt>好友加成</dt><dd>{friendship ? <>
          <span>{friendship.count} 位有效好友</span>
          <small>{friendship.effects
            ? `六田生長速度 +${friendship.effects.growthPercent}% · 收成 +${friendship.effects.harvestPercent}%`
            : "目前未生效"}</small>
        </> : remote?.failed ? "好友資料暫無法確認" : "目前未生效"}</dd></div>
        <div hidden={detail!==null&&detail!=="符咒加成"}><dt>符咒加成</dt><dd>{protectionActive || doubleLands.length ? <>
          {protectionActive && <div>保護符：全田保護，剩 {duration(protectionUntil - now)}</div>}
          {doubleLands.length > 0 && <>
            <div>雙倍符：額外給原始數量一次</div>
            <small>作用田：{doubleLands.map(land => land.landName).join("、")}</small>
          </>}
        </> : "目前未生效"}</dd></div>
        {detail==="現有種植排程"&&<div><dt>現有種植排程</dt><dd>已播的作物沿用原排程；表列成熟時間依現在播種計算。</dd></div>}
      </dl>
      <p className="farm-bonus-total"><strong>{additionalApplied ? "既有合計" : "農田合計"}</strong>
        {newBatches ? <span>成熟速度：{total.time.detail}<small>收成：{total.yield.detail}</small><small>已播田照原排程。</small></span> :
          <span>成熟速度 +{report.growth}% · 收成 +{report.harvest}%{report.newbie && !rate ? "，取整後 ×6" : ""}
           {rate > 0 && <small>前五田另計靈獸 +{rate}% · 第六田不加</small>}</span>}
      </p>
      <table className="farm-bonus-table" aria-label="六田原始和加成後數值">
        <thead><tr><th scope="col">農田</th><th scope="col">成熟時間<span>原始 → 加成後</span></th><th scope="col">滿田收成<span>原始 → 加成後</span></th></tr></thead>
        <tbody>{rows.map(row => {
          const {carry,nextMs,estimate}=row;
          return <tr key={row.id}>
            <th scope="row">{row.name}{!row.unlocked && <small>未解鎖</small>}</th>
            <td>{duration(row.baseMs)} <span aria-hidden="true">→</span> <strong>{duration(nextMs)}</strong>{row.recordedMs != null && row.recordedMs !== nextMs && <small>本批 {duration(row.recordedMs)}</small>}</td>
            <td>{row.baseYield} <span aria-hidden="true">→</span> <strong>{estimate}</strong> 株
              {carry && carry.carry>0 ? <small>同田留存 {(carry.carry/100).toFixed(2)} 株</small> :
                (!newBatches && estimateFor(row.id) && <small>含靈獸 +{rate}%</small>)}
            </td>
          </tr>;
        })}</tbody>
      </table>
      <DialogDescription id="farm-bonus-notes">成熟時間以現在播種計算；已播的作物沿用原排程。{newBatches ? "表列滿田產量為目前估算；實收整株入庫，餘額留同一田下次。" : "滿田產量以目前加成估算，入庫量以收成當時為準。"}{additionalApplied && "新增來源未併入估算。"}</DialogDescription>
      </>}
    </DialogContent>
  </Dialog>;
}
