import type { buildInboxHref } from "./farmInboxHref";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {displayRankUnits,peakLabels,rankBoardLabels,type PeakBoardRead,type PeakTrack,type RankBoard,type RankBoardRead,type RankKind,type RankPanelTransport} from "./farmV2RankReadContract";
import {describePeakRank,peakRewardResources} from "./farmV2PeakAwardPreview";
import {previewForDisplaySeat,rankRewardPreviewDisplay,type RewardPreview} from "./farmV2RankRewardPreview";
import {farmV2PeakLimitedArt} from "./farmV2PeakLimitedArt";
import {locate,rankArt,type ArtRect} from "./farmRankArtLayout";
import boardDesktop from "./rank-art/rank-board-desktop.webp";
import boardMobile from "./rank-art/rank-board-mobile.webp";
import peakDesktop from "./rank-art/rank-peak-desktop.webp";
import peakMobile from "./rank-art/rank-peak-mobile.webp";
import medal_farm_complete from "./rank-art/peak/farm_complete.webp";
import medal_divine_plants from "./rank-art/peak/divine_plants.webp";
import medal_aura_complete from "./rank-art/peak/aura_complete.webp";
import medal_all_beasts from "./rank-art/peak/all_beasts.webp";
import medal_all_formations from "./rank-art/peak/all_formations.webp";
import medal_collection_complete from "./rank-art/peak/collection_complete.webp";
import medal_heaven_complete from "./rank-art/peak/heaven_complete.webp";
import "./farmRankCandidatePanel.css";

type Props={enabled?:boolean;transport?:RankPanelTransport;onClose?:()=>void;initialBoard?:RankBoard;embeddedInDialog?:boolean;assetBase?:string;sharedInboxHref?:ReturnType<typeof buildInboxHref>};
const medals: Record<PeakTrack,string>={farm_complete:medal_farm_complete,divine_plants:medal_divine_plants,aura_complete:medal_aura_complete,all_beasts:medal_all_beasts,all_formations:medal_all_formations,collection_complete:medal_collection_complete,heaven_complete:medal_heaven_complete};
const rankTint: Record<RankBoard,string>={
 total:"#101a39",harvest:"#0d251a",income:"#281c0b",spirit_plant:"#0b2724",aura:"#211239",
 social:"#331329",merit:"#341707",collection:"#101f42",practice:"#341619",
};
const peakTint: Record<PeakTrack,string>={
 farm_complete:"#14351e",divine_plants:"#15372f",aura_complete:"#311644",all_beasts:"#382015",
 all_formations:"#142e4b",collection_complete:"#411c32",heaven_complete:"#40260e",
};
type Mode="week"|"season"|"history"|"peak";
const periodicLabels={...rankBoardLabels,harvest:"福田收成榜",income:"福田收入榜",spirit_plant:"靈植榜",aura:"靈韻榜",social:"仙緣活躍榜",merit:"功德榜",collection:"珍藏榜",practice:"勤修榜"};
const tabLabels={week:"週榜",season:"季榜",history:"歷史榜",peak:"登峰"} as const;
const displayDate = new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"short"});
const narrow="(max-width: 680px)";
function date(value?:string) {
 const d=new Date(value??"");
 return Number.isFinite(d.valueOf())?displayDate.format(d):"—";
}
function Countdown({seconds}:{seconds:number}) {
 const [left,setLeft]=useState(seconds);
 useEffect(()=>{
  setLeft(seconds);
  const started=Date.now();
  const timer=setInterval(()=>setLeft(Math.max(0,seconds-Math.floor((Date.now()-started)/1000))),60_000);
  return ()=>clearInterval(timer);
 },[seconds]);
 const d=Math.floor(left/86400),h=Math.floor(left%86400/3600),m=Math.floor(left%3600/60);
 return <div>距離本期結算：{d>0?`${d} 天 ${h} 小時`:h>0?`${h} 小時 ${m} 分鐘`:`${m} 分鐘`}</div>;
}
function useMobileArt() {
 const [mobile,setMobile]=useState(()=>typeof window!=="undefined"&&matchMedia(narrow).matches);
 useEffect(()=>{
  const media=matchMedia(narrow);
  const check=()=>setMobile(media.matches);
  media.addEventListener("change",check);
  check();
  return ()=>media.removeEventListener("change",check);
 },[]);
 return mobile;
}
type RequestState={key:string;data:RankBoardRead|PeakBoardRead|null;failed:boolean};
export function FarmRankCandidatePanel({enabled,transport,onClose,initialBoard,embeddedInDialog,assetBase,sharedInboxHref}:Props) {
 return enabled?<RankPanel key={transport?"protected":"catalogue"} transport={transport} onClose={onClose} initialBoard={initialBoard} embeddedInDialog={embeddedInDialog} assetBase={assetBase} sharedInboxHref={sharedInboxHref}/>:null;
}
function RankPanel({transport,onClose,initialBoard,embeddedInDialog,assetBase,sharedInboxHref}:Omit<Props,"enabled">) {
 const mobile=useMobileArt();
 const [mode,setMode]=useState<Mode>(initialBoard==="practice"?"season":"week");
 const [kind,setKind]=useState<RankKind>(initialBoard==="practice"?"season":"week");
 const [board,setBoard]=useState<RankBoard>(initialBoard??"total");
 const [track,setTrack]=useState<PeakTrack>("farm_complete");
 const [history,setHistory]=useState<string|null>(null);
 const [page,setPage]=useState(0);
 const [cursors,setCursors]=useState<(string|null)[]>([null]);
 const [info,setInfo]=useState<"own"|"reward"|"peak-award"|"peak-catalogue"|null>(null);
 const [periodicAward,setPeriodicAward]=useState<{snapshot:RankBoardRead;place:number;award:RewardPreview;mine:boolean}|null>(null);
 const [peakAward,setPeakAward]=useState<{place:string;award:NonNullable<ReturnType<typeof describePeakRank>>}|null>(null);
 const [result,setResult]=useState<RequestState|null>(null);
 const layer=useRef<HTMLElement>(null);
 const close=useRef<HTMLButtonElement>(null);
 const infoOpener=useRef<HTMLButtonElement>(null);
 function dismissInfo(){setInfo(null);(info==="peak-catalogue"?infoOpener.current:layer.current)?.focus({preventScroll:true});}
 const isPeak=mode==="peak";
 const cursor=cursors.at(-1)??null;
 const key=isPeak?JSON.stringify([track,cursor]):JSON.stringify([kind,board,history]);
 const current=transport&&result?.key===key?result:null;
 const candidate=current?.data&&"slots" in current.data&&current.data.kind===kind&&current.data.board===board?current.data:null;
 const choosingHistory=!!transport&&mode==="history"&&history===null;
 // The default board supplies the list of past cycles, not their standings.
 // Only the explicitly selected, confirmed settlement may appear as history.
 const rank=mode!=="history"?candidate:history!==null&&candidate?.period?.key===history&&candidate.period.settled===true?candidate:null;
 const peak=current?.data&&"entries" in current.data?current.data:null;
 const layout=rankArt[mobile?"mobile":"desktop"][isPeak?"peak":"board"];
 const art=isPeak?(mobile?peakMobile:peakDesktop):(mobile?boardMobile:boardDesktop);
 const size=10;
 const dataCount=peak?.entries.length??rank?.slots.length??0;
 const pages=Math.max(1,Math.ceil(dataCount/size));
 const viewPage=Math.min(page,pages-1);
 const reward=info==="reward"&&mode!=="history"&&periodicAward?.snapshot===rank?periodicAward:null;
 const own=rank?.personal;
 const historyUnavailable=mode==="history"&&history!==null&&!!current&&!rank;
 const canPrev=viewPage>0||isPeak&&cursors.length>1;
 const canNext=viewPage+1<pages||Boolean(isPeak&&peak?.next);
 useEffect(()=>{
  if(!transport)return;
  let current=true;
  const request=isPeak?transport.peak(track,cursor):transport.board(kind,board,history);
  void request.then(data=>{if(current)setResult({key,data,failed:false});},
   ()=>{if(current)setResult({key,data:null,failed:true});});
  return ()=>{current=false;};
 },[transport,isPeak,track,cursor,kind,board,history,key]);
 useEffect(()=>{layer.current?.focus({preventScroll:true});},[]);
 function modeTo(next:Mode) {
  setMode(next);setPage(0);setInfo(null);setHistory(null);setCursors([null]);
  if(next==="week"||next==="season"){setKind(next);if(next==="week"&&board==="practice")setBoard("total");}
 }
 function prev() {
  setInfo(null);
  if(viewPage>0)setPage(viewPage-1);
  else if(cursors.length>1){setCursors(cursors.slice(0,-1));setPage(1);}
 }
 function next() {
  setInfo(null);
  if(viewPage+1<pages)setPage(viewPage+1);
  else if(peak?.next){setCursors([...cursors,peak.next]);setPage(0);}
 }
 function hot(label:string, box:ArtRect, action:()=>void, options:{selected?:boolean;disabled?:boolean;content?:ReactNode;closer?:boolean;infoOpener?:boolean;styleClass?:string}={}) {
  return <button key={label} type="button" className={["farm-rank-hot",options.styleClass].filter(Boolean).join(" ")} style={locate(box,mobile)} ref={options.closer?close:options.infoOpener?infoOpener:undefined}
   aria-label={label} aria-pressed={options.selected} disabled={options.disabled} onClick={action}>{options.content}</button>;
 }
 const score=(n:string|null)=>displayRankUnits(n,rank?.scale??1);
 const labels=isPeak?["名次","玩家暱稱","達成時間","封號","獎勵","限定陳設"]:["名次","上榜門檻","玩家暱稱","積分","獎勵"];
 const columns=layout.columns.map(c=>`${c}fr`).join(" ");
 const tint=isPeak?peakTint[track]:rankTint[board];
 const rows=isPeak?(peak?.entries??[]).slice(viewPage*size,(viewPage+1)*size).map(r=>{
  const mine=r.mine&&r.place===peak?.mine?.place;
  const earned=describePeakRank(track,r.place);
  const cols:ReactNode[]=[r.place,mine?"我的名次":"—",mine?date(peak?.mine?.earnedAt):"—",earned?.title??"—",
   earned?<button type="button" className="farm-rank-reward-cell" aria-label={`第 ${r.place} 名獎勵`} onClick={()=>{
    setPeakAward({place:r.place,award:earned});setInfo("peak-award");
   }}>查看</button>:"—",earned?.decoration?.label??"—"];
  return {id:r.place,cells:cols};
 }):(rank?.slots??[]).slice(viewPage*size,(viewPage+1)*size).map(r=>{
  const award=rank&&mode!=="history"?previewForDisplaySeat(rank,r):null;
  const cell=award&&rank?<button type="button" className="farm-rank-reward-cell"
   aria-label={r.mine?undefined:`第 ${r.place} 名預期獎勵`} onClick={()=>{
    setPeriodicAward({snapshot:rank,place:r.place,award,mine:r.mine});setInfo("reward");
   }}>查看獎勵</button>:"—";
  // The selected period returns one minimum per slot, including unfilled slots.
  return {id:r.place,cells:[r.place,score(r.minimum),r.vacant?"懸缺":r.mine?"我的名次":"—",score(r.score),cell]};
 });
 const peakCatalogue=isPeak?[1,2,4].flatMap(place=>{
  const item=describePeakRank(track,String(place))?.decoration;
  const art=item&&farmV2PeakLimitedArt({source:"peak",name:item.label},assetBase);
  return item&&art?[{item,art}]:[];
 }):[];
 const absolutePage=isPeak?(cursors.length-1)*2+viewPage+1:viewPage+1;
 return <section ref={layer} tabIndex={-1} role={embeddedInDialog?undefined:"dialog"} aria-modal={embeddedInDialog?undefined:true} aria-label={embeddedInDialog?undefined:"天道榜冊"} className="farm-rank-modal" onKeyDown={event=>{
  if(embeddedInDialog){if(event.key==="Escape"&&info){event.preventDefault();event.stopPropagation();dismissInfo();}return;}
  if(event.key==="Escape"){event.stopPropagation();if(info)dismissInfo();else onClose?.();}
  if(event.key!=="Tab")return;
  const nodes=[...(layer.current?.querySelectorAll<HTMLElement>("button:not(:disabled),select:not(:disabled),a[href]")??[])];
  const first=nodes[0],last=nodes.at(-1);
  if(event.shiftKey&&(document.activeElement===first||document.activeElement===layer.current)){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 }}>
 <div className={`farm-rank-art ${mobile?"farm-rank-art-mobile":""}`}>
  <img alt="" className="farm-rank-original" src={art} width={mobile?1024:1672} height={mobile?1536:941} draggable={false}/>
  {hot("關閉天道榜冊",layout.close,()=>onClose?.(),{closer:true})}
  {(Object.keys(tabLabels) as Mode[]).map((tab,i)=>hot(tabLabels[tab],layout.tabs[i],()=>modeTo(tab),{selected:mode===tab,styleClass:"farm-rank-top-tab",content:<span>{tabLabels[tab]}</span>}))}
  {(isPeak?Object.entries(layout.peaks):Object.entries(layout.boards)).map(([id,rect])=>{
   if(isPeak){const pick=id as PeakTrack;return hot(peakLabels[pick],rect,()=>{setTrack(pick);setCursors([null]);setPage(0);setInfo(null);},{selected:track===pick,styleClass:`farm-rank-medal ${pick==="heaven_complete"?"farm-rank-medal-total":""}`,content:
    <span className="farm-rank-medal-face" style={{backgroundColor:peakTint[pick]}}><img src={medals[pick]} alt="" width={512} height={512}/><span>{peakLabels[pick]}</span></span>});}
   const pick=id as RankBoard;
   return hot(periodicLabels[pick],rect,()=>{setBoard(pick);setPage(0);setHistory(null);setInfo(null);},
    {selected:board===pick,disabled:pick==="practice"&&kind==="week"});
  })}
  <div className="farm-rank-table-art" role="table" aria-colcount={labels.length} aria-label={isPeak?peakLabels[track]:periodicLabels[board]}
   style={{...locate(layout.table,mobile),backgroundColor:tint}}>
   <div className="farm-rank-headings" role="row" style={{gridTemplateColumns:columns,height:`${layout.headings[3]/layout.table[3]*100}%`}}>
    {labels.map(label=><div key={label} role="columnheader">{label}</div>)}
   </div>
   <div className="farm-rank-grid" role="rowgroup">
    {Array.from({length:size},(_,r)=>{
     const row=rows[r];return <div className="farm-rank-row" role={row?"row":"presentation"} aria-hidden={!row} key={row?.id??`filler-${r}`} style={{gridTemplateColumns:columns}}>
      {labels.map((label,i)=>{
       const cell=row?.cells[i];
       return <div key={label} role={row?"cell":"presentation"} aria-colindex={row?i+1:undefined} className="farm-rank-cell" title={typeof cell==="string"?cell:label}>{cell}</div>;
      })}
     </div>;
    })}
   </div>
  </div>
  {hot("上一頁",layout.previous,prev,{disabled:!canPrev})}
  {isPeak&&!transport?
   hot("查看限定陳設",layout.page,()=>setInfo("peak-catalogue"),{infoOpener:true,content:<span>限定陳設</span>}):
   hot("我的排行資訊",layout.page,()=>setInfo("own"),{disabled:!transport||mode==="history"&&!rank,content:transport?<span>{isPeak?`第 ${absolutePage} 頁`:`${absolutePage}／${pages}`}</span>:<span>—</span>})}
  {hot("下一頁",layout.next,next,{disabled:!canNext})}
  {!transport&&!info&&<p role="status" className="farm-rank-overlay status" style={locate(layout.status,mobile)}>榜單資料尚未開放</p>}
  {transport&&!choosingHistory&&(!current||current.failed||historyUnavailable||(!isPeak&&!rank?.period&&mode!=="history")||(isPeak&&!dataCount))&&
   <p role="status" className="farm-rank-overlay status" style={locate(layout.status,mobile)}>{!current?"讀取中":current.failed?"暫時無法讀取排行榜。":historyUnavailable?"此期尚無可確認的結算結果。":isPeak?"尚無登峰紀錄。":"本期尚未開啟。"}</p>}
  {(choosingHistory||info&&info!=="reward"||reward)&&<aside className="farm-rank-overlay" aria-label={info==="peak-catalogue"?"限定陳設圖鑑":info==="peak-award"?"登峰名次對應獎勵":info==="reward"?"本期預期獎勵":info==="own"?"我的排行榜資訊":"歷史榜選擇"} style={locate(layout.status,mobile)}>
   {info==="peak-catalogue"?<><strong>{peakLabels[track]}・限定陳設</strong><div className="farm-rank-peak-catalogue">
    {peakCatalogue.map(({item,art})=><figure key={item.label}><img src={art.path} alt="" width={512} height={512}/><figcaption>{item.label}</figcaption></figure>)}
   </div><small>限定陳設圖鑑，非排行結果或領取紀錄。</small></>:
   info==="peak-award"&&peakAward?<><strong>第 {peakAward.place} 名・{peakAward.award.title}</strong>
    <div>{peakRewardResources(peakAward.award).map(([label,count])=><span key={label}>{label} ×{count}　</span>)}</div>
    {peakAward.award.decoration&&<div>{peakAward.award.decoration.rarity}品陳設：{peakAward.award.decoration.label}</div>}
    <small>顯示名次對應獎勵；實際發放以站內信為準。</small></>:
   info==="reward"&&reward?<><strong>{reward.mine?"維持目前名次可獲得":`第 ${reward.place} 名・預期獎勵`}</strong><div className="farm-rank-award-items">{rankRewardPreviewDisplay(reward.award,reward.snapshot).map(item=><span key={item.name}>{item.name} ×{item.quantity}</span>)}</div><small>以結算結果為準，由站內信發放。</small></>:info==="own"?
    (isPeak?<><strong>{peak?.mine?`我的永久名次：第 ${peak.mine.place} 名`:"尚未達成"}</strong>{peak?.mine&&<>
      <div>達成日期：{date(peak.mine.earnedAt)}</div>
      {sharedInboxHref&&<a href={sharedInboxHref} target="_top">前往站內信查看登峰獎勵</a>}
    </>}</>:
    <><strong>{own?.place!=null?`我的名次：第 ${own.place} 名`:"尚未上榜"}</strong>
     {rank?.period?.settled&&<small>已結算</small>}
     {own?.score!=null&&<div>我的積分：{score(own.score)}</div>}
     {own?.toMinimum!=null&&<div>距最低領獎門檻：{score(own.toMinimum)}</div>}
     {own?.toPrevious!=null&&<div>距前一名：{score(own.toPrevious)}</div>}
     {own?.toFirst!=null&&<div>距第一名：{score(own.toFirst)}</div>}
     {rank?.period&&!rank.period.settled&&own?.remainingSeconds!=null&&<Countdown seconds={own.remainingSeconds}/>}</>):
    <><label>榜期 <select aria-label="歷史榜期" value={kind} onChange={e=>{const next=e.target.value as RankKind;setKind(next);if(next==="week"&&board==="practice")setBoard("total");}}>
     <option value="week">週榜</option><option value="season">季榜</option></select></label>
     <label>結算期間 <select aria-label="結算期間" value="" disabled={!candidate?.history.length} onChange={e=>{const selected=e.target.value;if(!candidate?.history.some(c=>c.key===selected))return;setHistory(selected);setPage(0);}}>
      <option value="">{!current?"讀取期間中":current.failed?"暫時無法讀取期間":candidate?.history.length?"選擇期間":"暫無已結算期間"}</option>
      {candidate?.history.map(c=><option key={c.key} value={c.key}>{date(c.startsAt)} 至 {date(c.endsAt)}</option>)}
     </select></label></>}
   {info&&<button type="button" onClick={dismissInfo}>返回榜單</button>}
  </aside>}
 </div>
 </section>;
}
