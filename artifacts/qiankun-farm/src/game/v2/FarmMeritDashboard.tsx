import {useEffect,useRef,useState,type CSSProperties} from "react";
import {MERIT_QUICK_DONATION_COINS,notifyCommittedMeritDonation,workshopReadFailure,type MeritCandidateTransport,type MeritWorkshopQuote,type MeritWorkshopSnapshot} from "./farmV2MeritContract";
import {displayRankUnits,type RankBoardRead,type RankKind,type RankPanelTransport} from "./farmV2RankReadContract";
import {previewForDisplaySeat,rankRewardPreviewDisplay,type RewardPreview} from "./farmV2RankRewardPreview";
import {farmMeritDashboardArtLayout as layout} from "./farmMeritDashboardArtLayout";
import desktop from "./merit-art/merit-hall-dashboard-desktop.webp";
import mobileArt from "./merit-art/merit-hall-dashboard-mobile.webp";
import "./farmMeritDashboard.css";
import realmCatalog from "./farmMeritRealms.data.json";

const labels={ranking:"功德榜",donation:"功德捐獻",realm:"功德境界",rewards:"功德獎勵",history:"功德明細",rules:"功德說明"} as const;
type Section=keyof typeof labels;
const tabs=Object.keys(labels) as Section[];
const accent:Record<Section,string>={ranking:"#542327",donation:"#524024",realm:"#3e264f",rewards:"#533525",history:"#213851",rules:"#2c4528"};

const stamp=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"});
const plants=["曜金粟","月海曇","赤血參","天樞蔓","太微蓮","混沌晶華"] as const;
const medals=import.meta.glob<string>("./merit-medals/*.webp",{eager:true,query:"?url",import:"default"});
const furnishingAssets=import.meta.glob<string>("./merit-furnishings/GD*.webp",{eager:true,query:"?url",import:"default"});
const furnishingRows=[
 {id:"GD01",name:"紫玉功德蓮",level:8},
 {id:"GD02",name:"萬善金光碑",level:10},
 {id:"GD03",name:"九霄功德塔",level:12},
 {id:"GD04",name:"三界琉璃尊",level:13},
 {id:"GD05",name:"五華天德寶座",level:14},
 {id:"GD06",name:"七彩無極聖蓮",level:15},
].map(item=>({...item,art:furnishingAssets["./merit-furnishings/"+item.id+".webp"]}));
const toMedal=(level:number)=>medals["./merit-medals/"+String(level).padStart(2,"0")+".webp"];
// Display-only original authority: farm_v2_rank.merit_donation_units(numeric),
// read from the formal database. Actual donation gain comes exclusively from quote.
const donationTiers=[{from:0,to:1000,rate:10},{from:1000,to:5000,rate:5},{from:5000,to:10000,rate:4},{from:10000,to:50000,rate:2},{from:50000,to:null,rate:1}] as const;
type DonationQuote=MeritWorkshopQuote&{currentMerit?:string};
type MeritDisplaySnapshot=MeritWorkshopSnapshot&{medals?:number[];furnishings?:string[];realmRewardStatuses?:{level:number;status:"pending"|"claimed"}[]};
const integer=(value:unknown):bigint|null=>typeof value==="string"&&/^\d{1,40}$/.test(value)?BigInt(value):null;
const fmtDonation=(value:number|bigint|string|null)=>value===null?"—":displayRankUnits(String(value),1);
const sumDonation=(before:unknown,increment:unknown)=>{
 const a=integer(before),b=integer(increment);return a===null||b===null?null:a+b;
};

interface Props {
 transport?:Pick<MeritCandidateTransport,"state">&{
  pendingAmount?:()=>number|undefined;
  quote?:(amount:number)=>Promise<DonationQuote>;
  donate?:(amount:number)=>Promise<{status:"committed"}>;
 };
 embeddedInDialog?:boolean;
 rankTransport?:Pick<RankPanelTransport,"board">;
 onClose:()=>void;
 onDonationCommitted?:()=>void;
}
export function FarmMeritDashboard({transport,rankTransport,onClose,onDonationCommitted,embeddedInDialog=false}:Props) {
 const [mobile,setMobile]=useState(()=>typeof window!=="undefined"&&window.matchMedia("(max-width: 680px)").matches);
 const [section,setSection]=useState<Section>("ranking");
 const [kind,setKind]=useState<RankKind>("week");
 const [page,setPage]=useState(0);
 const [data,setData]=useState<MeritDisplaySnapshot|null>(null);
 const [rankResult,setRankResult]=useState<{kind:RankKind;data:RankBoardRead|null}|null>(null);
 const [selectedAward,setSelectedAward]=useState<{snapshot:RankBoardRead;place:number;award:RewardPreview}|null>(null);
 const [artError,setArtError]=useState(false);
 const [loadError,setLoadError]=useState<"access"|"unavailable"|null>(null);
 const layer=useRef<HTMLElement>(null);
 const [furnishingPage,setFurnishingPage]=useState<number|null>(null);
 const furnishingLauncher=useRef<HTMLButtonElement>(null);
 const furnishingReturn=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(furnishingPage===0||furnishingPage===2)furnishingReturn.current?.focus({preventScroll:true});
 },[furnishingPage]);
 const nav=layout[mobile?"mobile":"desktop"];
 const rank=rankResult?.kind===kind?rankResult.data:null;
 const awardView=section==="ranking"&&selectedAward?.snapshot===rank?selectedAward:null;
 const fmtScore=(v:string|null)=>displayRankUnits(v,rank?.scale??1);
 const pos=([x,y,w,h]:readonly[number,number,number,number]):CSSProperties=>({
  left:x/nav.reference[0]*100+"%",top:y/nav.reference[1]*100+"%",
  width:w/nav.reference[0]*100+"%",height:h/nav.reference[1]*100+"%",
 });
 const realms=data?.realms.length?data.realms:realmCatalog;
 const realm=realms.find(r=>r.level===data?.realm);
 const limited=[...new Set(realms.map(r=>r.limited_preview).filter((name):name is string=>Boolean(name)))];
 const count=section==="ranking"?(rank?.slots.length??0):section==="realm"?realms.length:
   section==="rewards"?realms.length+limited.length:section==="history"?data?.history.length??0:0;
 const pageSize=section==="ranking"||section==="history"?4:section==="realm"?6:section==="rewards"?3:4;
 const pages=Math.max(1,Math.ceil(count/pageSize));
 const visiblePage=Math.min(page,pages-1);
 const start=visiblePage*pageSize;

 useEffect(()=>{
  const m=window.matchMedia("(max-width: 680px)");
  const change=()=>setMobile(m.matches);
  m.addEventListener("change",change);change();
  return ()=>m.removeEventListener("change",change);
 },[]);
 useEffect(()=>{if(!embeddedInDialog)layer.current?.focus({preventScroll:true});},[embeddedInDialog]);
 useEffect(()=>{
  let live=true;
  setData(null);setLoadError(null);
  if(!transport)return;
  void transport.state().then(value=>{if(live)setData(value);},error=>{
    if(live)setLoadError(workshopReadFailure(error)==="access"?"access":"unavailable");
  });
  return ()=>{live=false;};
 },[transport]);
 useEffect(()=>{
  if(section!=="ranking"||!rankTransport)return;
  let live=true;
  void rankTransport.board(kind,"merit",null).then(value=>{
   if(live)setRankResult({kind,data:value.kind===kind&&value.board==="merit"?value:null});
  },()=>{if(live)setRankResult({kind,data:null});});
  return ()=>{live=false;};
 },[section,kind,rankTransport]);
 function choose(tab:Section){
  setSection(tab);setPage(0);setSelectedAward(null);setFurnishingPage(null);
 }
 function leaveFurnishings(){
  setFurnishingPage(null);
  requestAnimationFrame(()=>furnishingLauncher.current?.focus({preventScroll:true}));
 }
 function leaveAward(){
  if(!awardView)return;
  const place=awardView.place;
  setSelectedAward(null);
  requestAnimationFrame(()=>layer.current?.querySelector<HTMLButtonElement>(`button[data-merit-award="${place}"]`)?.focus({preventScroll:true}));
 }

 const [donation,setDonation]=useState<number|null>(null);
 const [donationQuote,setDonationQuote]=useState<{quote:DonationQuote;snapshot:MeritWorkshopSnapshot}|null>(null);
 const [donationMessage,setDonationMessage]=useState("");
 const [donating,setDonating]=useState(false);
 const donatingNow=useRef(false);
 const pendingAmount=transport?.pendingAmount?.();
 const activeDonation=pendingAmount ?? donation;
 const quoted=donationQuote?.quote.amount===activeDonation?donationQuote:null;
 const monthCoins=integer(data?.monthCoins);
 const currentTier=monthCoins===null?null:donationTiers.find(tier=>tier.to===null||monthCoins<BigInt(tier.to));
 // Older quote contracts lack the authoritative pre-donation balances. Never
 // mistake their `coins` (the requested amount) for the month's prior total.
 const quotedMerit=quoted?(integer(quoted.quote.currentMerit)!==null?quoted.quote.currentMerit:quoted.snapshot.merit):null;
 const quotedMonthCoins=quoted?(integer(quoted.quote.currentMerit)!==null?quoted.quote.coins:quoted.snapshot.monthCoins):null;
 async function handleDonation(amount:number,confirm:boolean) {
  if(!transport?.quote||!transport.donate||donatingNow.current)return;
  donatingNow.current=true;setDonating(true);setDonationMessage("");
  try{
   if(confirm){
    notifyCommittedMeritDonation(await transport.donate(amount),onDonationCommitted);
    setDonation(null);setDonationQuote(null);setDonationMessage("捐獻完成。");
    void transport.state().then(setData,()=>undefined);
   } else {
    // Fresh snapshot for the preview totals. Do not recalculate progressive gain.
    const snapshot=await transport.state();
    const quote=await transport.quote(amount);
    setData(snapshot);
    setDonationQuote(quote.eligible?{quote,snapshot}:null);
    setDonation(quote.eligible?amount:null);
    if(!quote.eligible)setDonationMessage("目前無法捐獻這個金額。");
   }
  }catch{setDonationMessage(confirm?"尚未確認捐獻結果，請用同一筆重試。":"目前無法查詢捐獻金額，請稍後再試。");}
  finally{donatingNow.current=false;setDonating(false);}
 }
 const snapshotStatus=!transport?"功德紀錄尚未開放查詢。":loadError==="access"?"登入狀態已失效，請重新進入福田。":loadError?"目前無法讀取功德資料。":"讀取功德資料中。";
 const ownedMedals=Array.isArray(data?.medals)?data.medals:null;
 const ownedFurnishings=Array.isArray(data?.furnishings)?data.furnishings:null;
 const totalMerit=integer(data?.merit);
 const earnedRealm=(threshold:number)=>totalMerit!==null&&totalMerit>=BigInt(threshold);
 const awardStatus=(level:number)=>{
  const status=Array.isArray(data?.realmRewardStatuses)?data.realmRewardStatuses.find(row=>row.level===level)?.status:undefined;
  // Historic directly credited rewards are owned and never reissued by the UI.
  if(status==="claimed"||ownedMedals?.includes(level))return "已領取";
  if(status==="pending")return "待領取（站內信）";
  return ownedMedals===null?"尚未確認":earnedRealm(realms.find(r=>r.level===level)?.threshold??Number.MAX_SAFE_INTEGER)?"尚未入庫":"未達成";
 };
 const rewardItem=(label:string,count:number,filename?:string)=><span className="farm-merit-reward-item" key={label}>{filename&&<img src={`${import.meta.env.BASE_URL??"/"}images/farm/items/${filename}`} alt="" width="24" height="24"/>}{label} ×{fmtDonation(count)}</span>;
 const rewardRows=[...realms.map(r=>({key:"reward-"+r.level,content:<><strong>{r.name}</strong><div className="farm-merit-reward-items">{rewardItem("金幣",r.coins,"reward-coins.webp")}{rewardItem("蘊靈砂",r.sand,"spirit-sand.webp")}{rewardItem("九霄玉髓",r.jade,"jade-marrow.webp")}{rewardItem("水晶",r.crystals)}</div><span>{awardStatus(r.level)}</span></>})),...limited.map(name=>{const item=furnishingRows.find(r=>r.name===name);return {key:"limited-"+name,content:<><strong>{name}</strong>{item?.art&&<img src={item.art} alt=""/>}<span>{item&&ownedFurnishings?.includes(item.id)?"已取得":ownedFurnishings===null?"尚未確認":"未取得"}</span></>};})];
 // The active read returns the complete authoritative event amounts, but legacy
 // history.total repeats the single donation. Reconstruct cumulative display
 // only when all event amounts reconcile exactly to the authoritative total.
 let running=0n;
 const historyRows=(data?.history??[]).slice().sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt)||a.id.localeCompare(b.id)).map(row=>{const amount=integer(String(row.merit));if(amount!==null)running+=amount;return {...row,cumulative:running,valid:amount!==null&&Number.isFinite(Date.parse(row.occurredAt))};}).reverse();
 const reconciledHistory=historyRows.every(row=>row.valid)&&integer(data?.merit)===running;
 return <section ref={layer} tabIndex={-1} role={embeddedInDialog?undefined:"dialog"} aria-modal={embeddedInDialog?undefined:true} aria-label={embeddedInDialog?undefined:"功德殿"} className="farm-merit-art-modal" onKeyDown={e=>{
  if(e.key==="Escape"&&furnishingPage!==null){e.preventDefault();e.stopPropagation();leaveFurnishings();return;}
  if(e.key==="Escape"&&awardView){e.preventDefault();e.stopPropagation();leaveAward();return;}
  if(embeddedInDialog)return;
  if(e.key==="Escape"){e.stopPropagation();onClose();return;}
  if(e.key!=="Tab")return;
  const nodes=[...(layer.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)")??[])];
  const first=nodes[0],last=nodes.at(-1);
  if(e.shiftKey&&(document.activeElement===first||document.activeElement===layer.current)){e.preventDefault();last?.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
 }}>
  <div className={"farm-merit-art-stage"+(mobile?" farm-merit-art-phone":"")+(artError?" farm-merit-art-missing":"")}>
   <img className="farm-merit-art-source" src={mobile?mobileArt:desktop} alt="" width={mobile?1024:1672} height={mobile?1536:941} onError={()=>setArtError(true)}/>
   <button type="button" className="farm-merit-art-hit" style={pos(nav.close)} aria-label="關閉功德殿" onClick={onClose}>{artError?"×":null}</button>
   {tabs.map(tab=><button type="button" key={tab} className="farm-merit-art-hit farm-merit-art-tab" style={pos(nav.tabs[tab])} aria-label={labels[tab]} aria-pressed={section===tab} onClick={()=>choose(tab)}>{artError?labels[tab]:null}</button>)}
   <output className="farm-merit-art-counter" aria-label="累計功德" style={pos(nav.meritTotal)}>{data?displayRankUnits(data.merit,1):"—"}</output>
   <output className="farm-merit-art-counter" aria-label="目前境界" style={pos(nav.currentRealm)}>{data?(realm?.name??"未入境"):"—"}</output>
   <div className="farm-merit-art-content" aria-label={labels[section]+"內容"} style={{...pos(nav.content),backgroundColor:accent[section]+"cf"}}>
    {section==="ranking"&&(awardView?<div className="farm-merit-art-stack" aria-label="功德榜預期獎勵">
     <strong>第 {awardView.place} 名・預期獎勵</strong>
     <div className="farm-merit-award-items">{rankRewardPreviewDisplay(awardView.award,awardView.snapshot).map(x=><span key={x.name}>{x.name} ×{x.quantity}</span>)}</div>
     <small>以結算結果為準，由站內信發放。</small>
     <button type="button" onClick={leaveAward} autoFocus>返回功德榜</button>
    </div>:<>
     <div className="farm-merit-art-inline">
      {(["week","season"] as const).map(period=><button key={period} type="button" aria-pressed={kind===period} onClick={()=>{setKind(period);setPage(0);setSelectedAward(null);}}>{period==="week"?"週榜":"季榜"}</button>)}
     </div>
     {!rankTransport?<span>功德榜尚未開放。</span>:rankResult?.kind!==kind?<span>讀取功德榜中。</span>:!rank?<span>目前無法讀取功德榜。</span>:!rank.period?<span>本期尚未開啟。</span>:
      <table className="farm-merit-rank-table" aria-label="功德榜"><colgroup><col style={{width:"11%"}}/><col style={{width:"25%"}}/><col style={{width:"25%"}}/><col style={{width:"22%"}}/><col style={{width:"17%"}}/></colgroup><thead><tr><th scope="col">名次</th><th scope="col">上榜門檻</th><th scope="col">玩家暱稱</th><th scope="col">積分</th><th scope="col">獎勵</th></tr></thead><tbody>
       {rank.slots.slice(start,start+pageSize).map(r=>{
        const award=previewForDisplaySeat(rank,r);
        return <tr key={r.place}><th scope="row">{r.place}</th><td title={fmtScore(r.minimum)}>{fmtScore(r.minimum)}</td><td>{r.vacant?"懸缺":r.mine?"我的名次":"—"}</td><td>{fmtScore(r.score)}</td>
         <td>{award?<button data-merit-award={r.place} type="button" aria-label={`第 ${r.place} 名預期獎勵`} onClick={()=>setSelectedAward({snapshot:rank,place:r.place,award})}>查看</button>:"—"}</td></tr>;
       })}
      </tbody></table>}
    </>)}
    {section==="donation"&&<div className="farm-merit-art-stack farm-merit-donation">
      {transport?.donate&&transport.quote&&data ? <>
       {activeDonation!=null ? <>
        {quoted?<div className="farm-merit-donation-preview" aria-label="後端捐獻試算">
         <span>扣除金幣：{fmtDonation(quoted.quote.amount)}</span><span>獲得功德：{fmtDonation(quoted.quote.gain)}</span>
         <span>捐後累計功德：{fmtDonation(sumDonation(quotedMerit,quoted.quote.gain))}</span><span>捐後本月捐獻：{fmtDonation(sumDonation(quotedMonthCoins,String(quoted.quote.amount)))}</span>
        </div>:<small>尚未確認的交易，請使用原金額確認結果。</small>}
        {quoted&&integer(quoted.quote.currentMerit)===null&&<small>預計累計以最新讀取的正式資料及伺服器試算加總。</small>}
        <div className="farm-merit-art-inline farm-merit-donation-confirm">
         <button type="button" disabled={donating} onClick={()=>void handleDonation(activeDonation,true)}>{pendingAmount!=null?"重試確認":"確認捐獻"} {fmtDonation(activeDonation)} 金幣</button>
         {pendingAmount==null&&<button type="button" disabled={donating} onClick={()=>{setDonation(null);setDonationQuote(null);}}>取消</button>}
        </div>
       </>:<div className="farm-merit-donation-choices" aria-label="選擇捐獻金額">
        {MERIT_QUICK_DONATION_COINS.map(amount=><button key={amount} type="button" aria-label={`${fmtDonation(amount)} 金幣`} disabled={donating} onClick={()=>void handleDonation(amount,false)}><strong>{fmtDonation(amount)}</strong><span>金幣</span></button>)}
       </div>}
       {donationMessage&&<span role="status">{donationMessage}</span>}
      </>:<span>捐獻尚未開放，這裡不會扣除金幣。</span>}
      {data&&<div className="farm-merit-donation-summary"><span>本月已捐獻 {fmtDonation(data.monthCoins)} 金幣</span><span>功德榜目前計分轉換率：{currentTier?`${currentTier.rate}%`:"—"}</span></div>}
      <div className="farm-merit-donation-tiers" aria-label="原核定每月捐獻級距">
       {donationTiers.map(tier=><div key={tier.from} aria-current={currentTier===tier?"true":undefined} className={currentTier===tier?"current":""}><span>{fmtDonation(tier.from)}{tier.to===null?" 以上":`–${fmtDonation(tier.to-1)}`}</span><strong>{tier.rate}%{currentTier===tier?"・目前":""}</strong></div>)}
      </div>
    </div>}
    {section==="realm"&&<ul className="farm-merit-realm-grid">{realms.slice(start,start+pageSize).map(r=><li key={r.level} className={r.level===data?.realm&&earnedRealm(r.threshold)?"current":""}>{toMedal(r.level)&&<img width="512" height="512" src={toMedal(r.level)} alt={r.name+"勳章"}/>}<strong>{r.name}</strong><span>{fmtDonation(r.threshold)} 功德</span><small>{!data?"尚未確認":earnedRealm(r.threshold)?r.level===data.realm?"目前境界":"已達成":"未達成"}</small></li>)}</ul>}
    {section==="rewards"&&(furnishingPage===null?<>
     <ul className="farm-merit-reward-grid">{rewardRows.slice(start,start+pageSize).map(r=><li key={r.key}>{r.content}</li>)}</ul>
     <small>發放狀態依正式境界獎勵紀錄。</small>
     <button type="button" ref={furnishingLauncher} onClick={()=>setFurnishingPage(0)}>查看功德專屬陳設</button>
    </>:<div className="farm-merit-furnishing-gallery" aria-label="功德專屬陳設圖鑑" role="group">
     <div className="farm-merit-furnishing-grid">{furnishingRows.slice(furnishingPage*2,furnishingPage*2+2).map(item=><figure key={item.id}>
      <img src={item.art} alt={item.name} width="512" height="512" decoding="async"/>
      <figcaption><b>{item.name}</b><small>第 {item.level} 階・{ownedFurnishings===null?"尚未確認":ownedFurnishings.includes(item.id)?"已取得":"未取得"}</small></figcaption>
     </figure>)}</div>
     <nav className="farm-merit-art-inline" aria-label="功德專屬陳設分頁">
      <button type="button" ref={furnishingReturn} onClick={leaveFurnishings}>返回功德獎勵</button>
      <button type="button" aria-label="上一頁" disabled={furnishingPage===0} onClick={()=>setFurnishingPage(furnishingPage-1)}>上頁</button>
      <span aria-live="polite">{furnishingPage+1}／3</span>
      <button type="button" aria-label="下一頁" disabled={furnishingPage>=2} onClick={()=>setFurnishingPage(furnishingPage+1)}>下頁</button>
     </nav>
    </div>)}
    {section==="history"&&(data?.history.length?<table className="farm-merit-history-table" aria-label="功德明細"><thead><tr>{["日期","來源","捐獻金幣","所得功德","累計功德"].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{historyRows.slice(start,start+pageSize).map(r=><tr key={r.id}><td>{Number.isFinite(Date.parse(r.occurredAt))?stamp.format(new Date(r.occurredAt)):"—"}</td><td>{r.species===null?"捐獻":"種植 "+(plants[r.species-1]??"靈植")}</td><td>{fmtDonation(r.coins)}</td><td>+{fmtDonation(r.merit)}</td><td>{reconciledHistory?fmtDonation(r.cumulative):"—"}</td></tr>)}</tbody></table>:data?<span>尚無功德紀錄。</span>:null)}
    {section==="rules"&&<div className="farm-merit-rules"><p><strong>功德捐獻</strong>　永久功德與捐獻金幣等額累計。須確認伺服器試算後才扣款。</p><p><strong>境界獎勵</strong>　功德累計達核定門檻即進入對應境界，對應獎勵由正式交易發放。</p><p><strong>功德榜</strong>　與天道榜冊共用排名，不重複結算或發獎。每月捐獻計分按核定級距遞減；永久功德不因換月而減少。</p></div>}
    {section==="history"&&!data&&<span>{snapshotStatus}</span>}
    {pages>1&&!awardView&&furnishingPage===null&&<nav className="farm-merit-art-inline" aria-label="功德殿分頁">
     <button type="button" disabled={visiblePage===0} onClick={()=>setPage(visiblePage-1)}>上頁</button>
     <span>{visiblePage+1}／{pages}</span>
     <button type="button" disabled={visiblePage+1>=pages} onClick={()=>setPage(visiblePage+1)}>下頁</button>
    </nav>}
   </div>
  </div>
 </section>;
}
