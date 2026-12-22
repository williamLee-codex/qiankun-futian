import {useEffect,useRef,useState,type CSSProperties} from "react";
import {notifyCommittedMeritDonation,workshopReadFailure,type MeritCandidateTransport,type MeritWorkshopSnapshot} from "./farmV2MeritContract";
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

interface Props {
 transport?:Pick<MeritCandidateTransport,"state">&{
  pendingAmount?:()=>number|undefined;
  quote?:(amount:number)=>Promise<{amount:number;eligible:boolean}>;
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
 const [data,setData]=useState<MeritWorkshopSnapshot|null>(null);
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
 const pageSize=section==="ranking"?3:section==="rewards"?2:3;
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
 const [donationMessage,setDonationMessage]=useState("");
 const [donating,setDonating]=useState(false);
 const donatingNow=useRef(false);
 const pendingAmount=transport?.pendingAmount?.();
 const activeDonation=pendingAmount ?? donation;
 async function handleDonation(amount:number,confirm:boolean) {
  if(!transport?.quote||!transport.donate||donatingNow.current)return;
  donatingNow.current=true;setDonating(true);setDonationMessage("");
  try{
   if(confirm){
    notifyCommittedMeritDonation(await transport.donate(amount),onDonationCommitted);
    setDonation(null);setDonationMessage("捐獻完成。");
    void transport.state().then(setData,()=>undefined);
   } else {
    const quote=await transport.quote(amount);
    setDonation(quote.eligible?amount:null);
    if(!quote.eligible)setDonationMessage("目前無法捐獻這個金額。");
   }
  }catch{setDonationMessage(confirm?"尚未確認捐獻結果，請用同一筆重試。":"目前無法查詢捐獻金額，請稍後再試。");}
  finally{donatingNow.current=false;setDonating(false);}
 }
 const snapshotStatus=!transport?"功德紀錄尚未開放查詢。":loadError==="access"?"登入狀態已失效，請重新進入福田。":loadError?"目前無法讀取功德資料。":"讀取功德資料中。";
 const rewardRows=[...realms.map(r=>({
  key:"reward-"+r.level,content:<>{r.name}：金幣 ×{r.coins}、蘊靈砂 ×{r.sand}、九霄玉髓 ×{r.jade}、水晶 ×{r.crystals}</>,
 })),...limited.map(name=>({key:"limited-"+name,content:<>{name}（功德專屬陳設）</>}))];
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
      <table aria-label="功德榜"><thead><tr><th scope="col">名次</th><th scope="col">玩家</th><th scope="col">積分</th><th scope="col">獎勵</th></tr></thead><tbody>
       {rank.slots.slice(start,start+pageSize).map(r=>{
        const award=previewForDisplaySeat(rank,r);
        return <tr key={r.place}><th scope="row">{r.place}</th><td>{r.vacant?"懸缺":r.mine?"我的名次":"—"}</td><td>{fmtScore(r.score)}</td>
         <td>{award?<button data-merit-award={r.place} type="button" aria-label={`第 ${r.place} 名預期獎勵`} onClick={()=>setSelectedAward({snapshot:rank,place:r.place,award})}>查看</button>:"—"}</td></tr>;
       })}
      </tbody></table>}
    </>)}
    {section==="donation"&&<div className="farm-merit-art-stack">
      {transport?.donate&&transport.quote&&data ? <>
       {activeDonation!=null ? <div className="farm-merit-art-inline">
        <button type="button" disabled={donating} onClick={()=>void handleDonation(activeDonation,true)}>{pendingAmount!=null?"重試確認":"確認捐獻"} {activeDonation} 金幣</button>
        {pendingAmount==null&&<button type="button" disabled={donating} onClick={()=>setDonation(null)}>取消</button>}
       </div>:<div className="farm-merit-art-inline" aria-label="選擇捐獻金額">
        {[100,500,1000,5000,10000].map(amount=><button key={amount} type="button" disabled={donating} onClick={()=>void handleDonation(amount,false)}>{amount} 金幣</button>)}
       </div>}
       {donationMessage&&<span role="status">{donationMessage}</span>}
      </>:<span>捐獻尚未開放，這裡不會扣除金幣。</span>}
      {data&&<span>本月已捐獻 {displayRankUnits(data.monthCoins,1)} 金幣</span>}
    </div>}
    {section==="realm"&&<ul>{realms.slice(start,start+pageSize).map(r=><li key={r.level}>{toMedal(r.level)&&<img width="24" height="24" src={toMedal(r.level)} alt={r.name+"勳章"}/>}<b>{r.name}</b>・{displayRankUnits(String(r.threshold),1)} 功德{r.level===data?.realm?"・目前境界":""}</li>)}</ul>}
    {section==="rewards"&&(furnishingPage===null?<>
     <ul>{rewardRows.slice(start,start+pageSize).map(r=><li key={r.key}>{r.content}</li>)}</ul>
     <small>這是境界獎勵一覽，不代表已發放。</small>
     <button type="button" ref={furnishingLauncher} onClick={()=>setFurnishingPage(0)}>查看功德專屬陳設</button>
    </>:<div className="farm-merit-furnishing-gallery" aria-label="功德專屬陳設圖鑑" role="group">
     <div className="farm-merit-furnishing-grid">{furnishingRows.slice(furnishingPage*2,furnishingPage*2+2).map(item=><figure key={item.id}>
      <img src={item.art} alt={item.name} width="512" height="512" decoding="async"/>
      <figcaption><b>{item.name}</b><small>第 {item.level} 階</small></figcaption>
     </figure>)}</div>
     <nav className="farm-merit-art-inline" aria-label="功德專屬陳設分頁">
      <button type="button" ref={furnishingReturn} onClick={leaveFurnishings}>返回功德獎勵</button>
      <button type="button" aria-label="上一頁" disabled={furnishingPage===0} onClick={()=>setFurnishingPage(furnishingPage-1)}>上頁</button>
      <span aria-live="polite">{furnishingPage+1}／3</span>
      <button type="button" aria-label="下一頁" disabled={furnishingPage>=2} onClick={()=>setFurnishingPage(furnishingPage+1)}>下頁</button>
     </nav>
    </div>)}
    {section==="history"&&(data?.history.length?<ul>{data.history.slice(start,start+pageSize).map(r=><li key={r.id}>{Number.isFinite(Date.parse(r.occurredAt))?stamp.format(new Date(r.occurredAt))+"・":""}{r.species===null?"捐獻 "+displayRankUnits(String(r.coins),1)+" 金幣":"種植 "+(plants[r.species-1]??"靈植")}・+{displayRankUnits(String(r.merit),1)} 功德，累計 {displayRankUnits(r.total,1)}</li>)}</ul>:data?<span>尚無功德紀錄。</span>:null)}
    {section==="rules"&&<ul><li>捐獻開放後，僅使用伺服器試算；須確認後才扣款。</li><li>功德累計達核定門檻即進入對應境界。</li><li>功德榜與天道殿共用同一份排行，不重複結算或發獎。</li></ul>}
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
