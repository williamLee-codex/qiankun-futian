import type {CSSProperties} from "react";
import {DialogClose} from "@/components/ui/dialog";
import "./farmFieldBonusArtwork.css";

type RateLines={lines:readonly string[];detail:string};
function FarmBonusNumber({label,total}:{label:string;total:RateLines}) {
 return <div className="farm-bonus-art-number"><span>{label}</span>
  <strong className={total.lines.length>1?"farm-bonus-total-split":undefined} title={total.detail} aria-label={total.detail}>
   {total.lines.map(line=><span key={line}>{line}</span>)}
  </strong>
 </div>;
}
type Card={label:string;short:string;status:string};
type Row={id:number;name:string;unlocked:boolean;baseTime:string;nextTime:string;baseYield:number;estimate:number};
const portrait="(max-width: 640px) and (orientation: portrait)";

export function FarmFieldBonusImage({ready,onLoad,onError}:{
  ready:boolean;onLoad:()=>void;onError:()=>void;
}) {
  const base=(import.meta.env.BASE_URL??"/")+"images/farm/bonus-board/";
  return <picture data-farm-bonus-art className={ready?"farm-bonus-art-image":"farm-bonus-art-preload"} aria-hidden="true">
    <source media={portrait} srcSet={base+"mobile.webp"}/>
    <img src={base+"desktop.webp"} alt="" onLoad={onLoad} onError={onError} decoding="async" draggable={false}
      width={1672} height={926}/>
  </picture>;
}

export function FarmFieldBonusArtwork({cards,rows,total,notes,onDetails}:{
  cards:readonly Card[];rows:readonly Row[];total:{yield:RateLines;time:RateLines};notes:readonly string[];
  onDetails:(label:string)=>void;
}) {
  return <>
    <section className="farm-bonus-art-cards" aria-label="加成來源與現有排程">
      {cards.map((card,i)=><button type="button" className="farm-bonus-art-card" key={card.label}
        style={{"--bonus-column":i%4,"--bonus-row":Math.floor(i/4)} as CSSProperties}
        onClick={()=>onDetails(card.label)} aria-label={`查看${card.label}：${card.status}`}>
        <span><b>{card.short}</b><small>{card.status}</small></span>
      </button>)}
    </section>
    <div className="farm-bonus-art-totals" aria-label="目前生效的總加成">
      <FarmBonusNumber label="收成" total={total.yield}/>
      <FarmBonusNumber label="成熟速度" total={total.time}/>
    </div>
    <table role="table" className="farm-bonus-art-table" aria-label="六田原始和加成後數值">
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">田別</th><th role="columnheader" scope="col"><span>成熟時間</span></th><th role="columnheader" scope="col"><span>滿田收成</span></th></tr></thead>
      <tbody role="rowgroup">{rows.map(row=><tr role="row" key={row.id} data-locked={!row.unlocked}>
        <th role="rowheader" scope="row" aria-label={row.name+(row.unlocked?"":"，未解鎖")}><span>第{row.id}田</span></th>
        <td role="cell" title={row.unlocked?`${row.baseTime} → ${row.nextTime}`:"未解鎖"}>{shortTime(row.baseTime)} → <strong>{shortTime(row.nextTime)}</strong></td>
        <td role="cell">{row.baseYield} → <strong>{row.estimate}</strong> 株</td>
      </tr>)}</tbody>
    </table>
    <div className="farm-bonus-art-notes" id="farm-bonus-art-notes">
      {notes.map(line=><span key={line}>{line}</span>)}
    </div>
    <DialogClose asChild><button type="button" className="farm-bonus-art-close" aria-label="關閉福田加成"/></DialogClose>
  </>;
}
function shortTime(text:string){ return text.replaceAll("小時","時"); }
