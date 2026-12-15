import {useEffect,useRef,useState} from "react";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "@/components/ui/dialog";
import {LINLANG_CATALOG,LINLANG_TOTAL,linlangArtwork,linlangDiscovery} from "./linlangCatalog";
import {LINLANG_SERIES,LINLANG_SERIES_ITEMS,linlangSeriesProgress,linlangCanPurchase} from "./linlangSeriesRules";
import {RELEASED_DECOR} from "./decorCatalog";
import type {WorkshopWarehouse} from "./workshopRuntime";
import "./farmLinlangGallery.css";

export function FarmLinlangGallery({warehouse,open,onOpenChange,onRestoreFocus,commerce}:{
  warehouse:WorkshopWarehouse; open:boolean; onOpenChange:(open:boolean)=>void; onRestoreFocus?:()=>void;
  commerce?: {purchase:(catalogId:string)=>Promise<boolean>;busy?:boolean};
}) {
  const [page,setPage]=useState(0);
  const [series,setSeries]=useState(1);
  const [detail,setDetail]=useState<string|null>(null);
  const [focused,setFocused]=useState<string|null>(null);
  const cards = useRef<HTMLDivElement|null>(null);
  const [submitting,setSubmitting]=useState(false);
  const [notice,setNotice]=useState("");
  const requestInFlight=useRef(false);
  const known=linlangDiscovery(warehouse,!!commerce);
  const seriesItems=LINLANG_CATALOG.slice((series-1)*10,series*10);
  const last=Math.ceil(seriesItems.length/6)-1;
  const active=LINLANG_CATALOG.find(entry=>entry.id===detail);
  const activeRule=LINLANG_SERIES_ITEMS.find(item=>item.id===detail);
  const receipts=Object.fromEntries((known??[]).map(id=>[id,1]));
  const owned=(id:string)=>warehouse.workshop?.decor?.some(asset=>asset.catalogId===id)===true;
  const repeatable=(id:string)=>RELEASED_DECOR.find(entry=>entry.id===id)?.repeatable===true;
  const canBuy=(id:string)=>known!==null && linlangCanPurchase(id,receipts) && (!owned(id)||repeatable(id));
  async function purchase(id:string){
    if(!commerce || commerce.busy || requestInFlight.current || !canBuy(id))return;
    requestInFlight.current=true;setSubmitting(true);setNotice("");
    try{
      setNotice(await commerce.purchase(id)?"已送出，收藏以伺服器紀錄為準":"未確認購買結果，請先查看伺服器紀錄");
    }catch{setNotice("未確認購買結果，請先查看伺服器紀錄");}
    finally{requestInFlight.current=false;setSubmitting(false);}
  }
  const art=(id:string)=>linlangArtwork(id,import.meta.env.BASE_URL);
  function status(entry:typeof LINLANG_CATALOG[number]) {
    if(entry.status==="pending"&&!commerce)return "未開放取得";
    if(commerce && known!==null&&!known.includes(entry.id)&&!linlangCanPurchase(entry.id,receipts))return "未達收藏門檻";
    return known===null?"尚無收藏資料":known.includes(entry.id)?"已收藏":"尚未收藏";
  }
  useEffect(()=>{
    if(!open){setDetail(null);setPage(0);setSeries(1);setFocused(null);setNotice("");}
  },[open]);
  useEffect(()=>{
    if(open&&!detail&&focused) cards.current?.querySelector<HTMLButtonElement>(`[data-id="${focused}"]`)?.focus({preventScroll:true});
  },[open,detail,focused]);
  const close=()=>{if(!requestInFlight.current)onOpenChange(false);};
  return <Dialog open={open} onOpenChange={value=>{if(!requestInFlight.current)onOpenChange(value);}}>
    <DialogContent className="farm-lingyun-board farm-linlang-gallery [&>button.absolute]:hidden"
      onCloseAutoFocus={event=>{if(onRestoreFocus){event.preventDefault();onRestoreFocus();}}}
      onEscapeKeyDown={event=>{if(requestInFlight.current){event.preventDefault();return;}if(detail){event.preventDefault();setDetail(null);}}}>
      <header className="farm-linlang-header">
        <DialogTitle>琳琅閣</DialogTitle>
        {known!==null&&<span aria-live="polite">已收藏 {known.length}／{LINLANG_TOTAL}</span>}
        <button type="button" aria-label="關閉琳琅閣" onClick={close} disabled={submitting}>關閉</button>
      </header>
      <DialogDescription className="sr-only">既有陳設的圖鑑和收藏紀錄。</DialogDescription>
      {active?<figure className="farm-linlang-portrait">
        <img src={art(active.id)?.path} alt={active.name} width={1024} height={1024} draggable={false} />
        <figcaption><span>{LINLANG_SERIES[series-1].label}</span><span>{active.id}</span>{!art(active.id)?.embeddedLabel && <span>{active.name}</span>}<span>{status(active)}</span></figcaption>
        {activeRule&&<div aria-label="陳設規格" style={{fontSize:12,textAlign:"center"}}>
          <div><span>{activeRule.grade}</span>・<span>{activeRule.price.toLocaleString("en-US")} 金幣</span></div>
          <div>展示時：<span>速度、收成、販售各 +{activeRule.perStatPct}%</span></div>
          {!activeRule.grandfathered&&<div>{known===null?"收藏資料尚未取得":`收藏 SERIES ${activeRule.series-1} 陳設 ${linlangSeriesProgress(activeRule.series,receipts).collected}／8`}</div>}
        </div>}
        {commerce && <div className="farm-linlang-purchase">
          <button type="button" disabled={submitting||commerce.busy||!canBuy(active.id)} onClick={()=>void purchase(active.id)}>購買</button>
          {owned(active.id)&&!repeatable(active.id)&&<span>已持有</span>}
          {notice && <p role="status">{notice}</p>}
        </div>}
        <button type="button" autoFocus disabled={submitting} onClick={()=>{setDetail(null);setNotice("");}}>返回圖鑑</button>
      </figure>:<>
        <nav className="farm-linlang-series" aria-label="陳設系列">
          {LINLANG_SERIES.map(item=><button key={item.number} type="button" aria-pressed={series===item.number}
            onClick={()=>{setSeries(item.number);setPage(0);setFocused(null);}}>
            <span>{item.label}</span><small>{item.name}</small>
          </button>)}
        </nav>
        <div ref={cards} className="farm-linlang-cards" role="group" aria-label="陳設圖鑑">
          {seriesItems.slice(page*6,page*6+6).map(entry=>
            <button className="farm-linlang-card" key={entry.id} type="button" aria-label={`查看${entry.name}`}
              data-id={entry.id}
              onClick={()=>{setFocused(entry.id);setDetail(entry.id);}}>
              <img src={art(entry.id)?.path} alt="" width={1024} height={1024} decoding="async" draggable={false}/>
              {!art(entry.id)?.embeddedLabel && <span>{entry.name}</span>}
              <small>{status(entry)}</small>
            </button>)}
        </div>
        <nav className="farm-linlang-pages" aria-label="圖鑑翻頁">
          <button type="button" disabled={page===0} onClick={()=>{setFocused(null);setPage(page-1);}}>上一頁</button>
          <span aria-live="polite">{page+1}／{last+1}</span>
          <button type="button" disabled={page===last} onClick={()=>{setFocused(null);setPage(page+1);}}>下一頁</button>
        </nav>
      </>}
    </DialogContent>
  </Dialog>;
}
