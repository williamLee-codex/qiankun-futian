import {useEffect,useId,useRef,useState,type CSSProperties,type ReactNode,type Ref,type RefObject} from "react";
import type {MeritWorkshopSnapshot} from "./farmV2MeritContract";
import desktop from "./mountain-art/mountain-desktop.webp?url";
import mobile from "./mountain-art/mountain-mobile.webp?url";
import "./farmMountainArtwork.css";

const names=["曜金粟","月海曇","赤血參","天樞蔓","太微蓮","混沌晶華"];
const labels=["累計種植","靈山功德","總功德","永久靈韻"];
const purposes=["六峰累計株數","種植獲得功德","所有來源功德","種植永久加成"];
const metrics=["total-planted","planting-merit","total-merit","permanent-aura"];
const tableRows=[["planted","該峰株數"],["planting-merit","靈山功德"],["merit","總功德"],["aura","永久靈韻"]] as const;
const clusterPositions=[[50,78],[31,80],[69,80],[13,84],[87,84],[41,56],[59,56]] as const;
const fmt=new Intl.NumberFormat("zh-TW");
const mountTimes=new Intl.DateTimeFormat("zh-TW",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Taipei"});
const asCount=(s:string|undefined)=>s!==undefined&&/^(0|[1-9][0-9]*)$/.test(s)?BigInt(s):null;
const countText=(n:bigint|null)=>n===null?"待確認":fmt.format(n);

// Positioning on each approved original, in separate design canvases.
type Box=readonly [x:number,y:number,width:number,height:number];
function box(desk:Box,phone:Box):CSSProperties {
 const style:Record<string,string>={};
 for(const [prefix,values,dimensions] of [["d",desk,[1040,585]],["m",phone,[613,920]]] as const) {
   values.forEach((value,i)=>style[`--${prefix}${"xywh"[i]}`]=`${100*value/dimensions[i%2]!}%`);
 }
 return style;
}
function well(x:number,y:number,w:number,h:number):Box {return [x-w/2,y-h/2,w,h];}
const deskPeakX=[73,225,377,527,678,828];
const deskCountsX=[180,331,483,632,782,932];
const phonePeakX=[44,222,399];
const phoneCountsX=[169,346,524];
function Value({value,testId,label,style}:{
 value:bigint|null;testId:string;label:string;style?:CSSProperties;
}) {
 const rendered=countText(value);
 return <span className={"farm-mountain-art-value"+(style?" farm-mountain-art-spot":"")}
  data-testid={testId} aria-label={`${label}：${value===null?"未載入":rendered}`}
  title={rendered.length>6?rendered:undefined}
  style={{...style,"--number-scale":Math.min(1,7/rendered.length)} as CSSProperties}>{rendered}</span>;
}

interface Props {
 readOnly?:boolean;
 data:MeritWorkshopSnapshot|null;
 message:string;
 species:number;
 busy:boolean;
 pendingPlant:boolean;
 confirming:boolean;
 onCancel:()=>void;
 onChoose:(species:number)=>void;
 onRequest:()=>void;
 onConfirm:()=>void;
 onExit:()=>void;
 onHelpEntry?:()=>void;
 onImageError:()=>void;
 meritEntryRef?:Ref<HTMLButtonElement>;
}

function Sheet({name,close,busy,trigger,children}:{
 name:string;close:()=>void;busy:boolean;trigger:RefObject<HTMLButtonElement|null>;children:ReactNode;
}) {
 const element=useRef<HTMLDialogElement>(null);
 const id=useId();
 useEffect(()=>{
   const dialog=element.current;
   if(!dialog)return;
   const opener=trigger.current;
   const selected=dialog.closest("section")?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
   if(typeof dialog.showModal==="function")dialog.showModal();
   else dialog.setAttribute("open","");
   return ()=>{
    if(typeof dialog.close==="function")dialog.close();
    // Escape and mobile taps both return keyboard focus to the opening control.
    // After a successful plant disables that control, return to its selected peak.
    requestAnimationFrame(()=>{
     if(dialog.open)return;
     if(opener?.isConnected&&!opener.disabled)opener.focus({preventScroll:true});
     else if(selected?.isConnected&&!selected.disabled)selected.focus({preventScroll:true});
    });
   };
 },[trigger]);
 return <dialog ref={element} className="farm-mountain-art-sheet" aria-labelledby={id}
  onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <h3 id={id}>{name}</h3>
  {children}
 </dialog>;
}

export function FarmMountainArtwork({readOnly=false,data,message,species,busy,pendingPlant,confirming,onCancel,onChoose,
 onRequest,onConfirm,onExit,onHelpEntry,onImageError,meritEntryRef}:Props) {
 const helpId=useId();
 const sheetTrigger=useRef<HTMLButtonElement>(null);
 const [info,setInfo]=useState<"records"|"help"|null>(null);
 const [page,setPage]=useState(0);
 const bySpecies=new Map(data?.mountains.map(x=>[x.species,x]));
 const counts=names.map((_,i)=>asCount(bySpecies.get(i+1)?.planted));
 const total=counts.every(x=>x!==null)?counts.reduce<bigint>((sum,count)=>sum+(count??0n),0n):null;
 // 0023 sets a single fixed award per species. The returned counts are lifetime,
 // whereas history is a recent window; never mistake that window for a lifetime sum.
 const plantingMerit=total===null?null:counts.reduce<bigint>(
   (sum,count,i)=>sum+(count??0n)*BigInt(bySpecies.get(i+1)!.perPlantMerit),0n);
 const peak=bySpecies.get(species);
 const name=names[species-1];
 const canPlant=Boolean(peak?.displayed&&peak.available>0);
 const canAct=!readOnly&&(canPlant||pendingPlant);
 const before=[counts[species-1]??null,plantingMerit,asCount(data?.merit),asCount(data?.permanentAura)];
 const deltas=peak?[1n,BigInt(peak.perPlantMerit),BigInt(peak.perPlantMerit),BigInt(peak.perPlantAura)]:null;
 const summary=[total,plantingMerit,before[2]??null,before[3]??null];
 const selectedCount=counts[species-1]??null;
 const clusterSize=selectedCount===null?0:[1n,2n,4n,8n,16n,32n,64n].filter(n=>n<=selectedCount).length;
 const records=data?.history.filter(x=>x.species!==null)??[];
 const sheet=confirming?"confirm":info;
 const closeSheet=()=>{if(confirming)onCancel();else setInfo(null);};
 return <section className="farm-mountain-art" aria-label="靈山" lang="zh-Hant">
  <h2 className="farm-mountain-art-sr">靈山</h2>
  <picture className="farm-mountain-art-bg">
    <source srcSet={mobile} media="(max-aspect-ratio: 1/1)"/>
    <img src={desktop} alt="" decoding="async" onError={onImageError}/>
  </picture>
  <button type="button" className="farm-mountain-art-spot farm-mountain-art-control" aria-label="關閉靈山"
    style={box([984,0,53,54],[556,0,57,60])} disabled={busy} onClick={onExit}/>
  <div className="farm-mountain-art-spot farm-mountain-summary" style={box([80,79,880,65],[44,101,524,64])}>
   {summary.map((n,i)=><div key={metrics[i]}><strong>{labels[i]}</strong>
    <Value value={n} testId={`mountain-${metrics[i]}`} label={labels[i]!}/><small>{purposes[i]}</small></div>)}
  </div>
  <nav aria-label="六峰">
   {names.map((label,i)=>{
    const col=i%3,row=Math.floor(i/3);
    const desktopBox:Box=[deskPeakX[i]!,154,i===0?143:139,83];
    const phoneBox:Box=[phonePeakX[col]!,175+87*row,170,78];
    const d=well(deskCountsX[i]!-desktopBox[0],219-desktopBox[1],48,20);
    const m=well(phoneCountsX[col]!-phoneBox[0],234+87*row-phoneBox[1],49,25);
    // Wells within the hit target, instead of a second interactive layer.
    const inBox=(b:Box,parent:Box,w:number,h:number):Box=>
     [b[0]*w/parent[2],b[1]*h/parent[3],b[2]*w/parent[2],b[3]*h/parent[3]];
    return <button key={label} type="button" className="farm-mountain-art-spot farm-mountain-art-control"
     style={box(desktopBox,phoneBox)} disabled={busy} aria-label={label} aria-pressed={species===i+1}
     aria-describedby={`${helpId}-${i+1}`} onClick={()=>onChoose(i+1)}>
     <span className="farm-mountain-art-sr" id={`${helpId}-${i+1}`}>已種植：{counts[i]===null?"未載入":`${countText(counts[i]??null)} 盆`}</span>
     <Value value={counts[i]??null} label={`${label}已種植`} testId={`mountain-count-${i+1}`}
      style={box(inBox(d,desktopBox,1040,585),inBox(m,phoneBox,613,920))}/>
    </button>;
   })}
  </nav>
  {name&&<figure className="farm-mountain-art-spot farm-mountain-art-divine"
    style={box([86,259,415,130],[56,358,501,102])}>
    <div className="farm-mountain-plant-cluster" aria-hidden="true">
     {clusterPositions.slice(0,clusterSize).map(([x,y],i)=><img key={i} alt="" src={`${import.meta.env.BASE_URL}images/mountain/plant-0${species}.webp`} draggable={false} style={{left:`${x}%`,top:`${y}%`}}/>)}
    </div>
    <figcaption data-testid="mountain-divine-status">{name}峰・{selectedCount===null?"待讀取":selectedCount===0n?"尚未種植":`已種植 ${countText(selectedCount)} 株`}</figcaption>
  </figure>}
  <div className="farm-mountain-art-spot farm-mountain-preview" style={box([532,255,434,143],[48,480,516,142])}>
   <table aria-label="種植效益預覽"><thead><tr><th>項目</th><th>目前數值</th><th>本次增加</th><th>種植後數值</th></tr></thead><tbody>
    {tableRows.map(([key,label],i)=>{const initial=before[i]??null;const delta=deltas?.[i]??null;return <tr key={key}><th scope="row">{label}</th>
     <td><Value value={initial} label={`${label}目前數值`} testId={`mountain-before-${key}`}/></td>
     <td><Value value={delta} label={`${label}本次增加`} testId={`mountain-increase-${key}`}/></td>
     <td><Value value={initial!==null&&delta!==null?initial+delta:null} label={`${label}種植後數值`} testId={`mountain-after-${key}`}/></td></tr>;})}
   </tbody></table>
  </div>
  <div className="farm-mountain-art-spot farm-mountain-art-condition" aria-live="polite"
   style={box([296,411,648,50],[67,667,478,39])}>
    {peak && !readOnly && <p>{name}：可種 {fmt.format(peak.available)} 盆</p>}
    {message ? <p role={confirming?undefined:"status"}>{message}</p> : <p>
      {pendingPlant?"上次種植待核對，請點「種植靈山」接續。":peak ? (!peak.displayed?"須先展示同種神級盆栽。":canPlant?"用 1 盆同種神級盆栽，種下不可取回。":"須另備 1 盆未展示的同種神級盆栽。")
       : data?"目前無法讀取這一峰的盆栽數量。":"讀取靈山紀錄中…"}
    </p>}
  </div>
  <button type="button" className="farm-mountain-art-spot farm-mountain-art-control"
   aria-label="種植紀錄" style={box([88,476,168,51],[50,783,244,47])}
   disabled={busy} onClick={e=>{sheetTrigger.current=e.currentTarget;setPage(0);setInfo("records");}}/>
  <button type="button" className="farm-mountain-art-spot farm-mountain-art-control farm-mountain-art-plant"
   aria-label={pendingPlant?"種植靈山：接續上次種植":"種植靈山"} style={box([277,473,238,52],[46,715,255,60])}
   disabled={busy||!canAct} onClick={e=>{sheetTrigger.current=e.currentTarget;onRequest();}}/>
  <button type="button" className="farm-mountain-art-spot farm-mountain-art-control farm-mountain-art-fruit"
   aria-label="收成靈果" style={box([532,473,238,52],[312,715,255,60])} disabled/>
  <button type="button" className="farm-mountain-art-spot farm-mountain-art-control"
   aria-label="靈山說明" style={box([785,476,169,51],[319,783,242,47])}
   disabled={busy} onClick={e=>{sheetTrigger.current=e.currentTarget;setInfo("help");}}/>
  {sheet && <Sheet key={sheet} name={sheet==="confirm"?"確認種植":sheet==="records"?"種植紀錄":"靈山說明"}
   busy={busy} trigger={sheetTrigger} close={closeSheet}>
   {sheet==="confirm" ? <>
    {pendingPlant?<p>核對上次已確認的種植，不會重複扣除。</p>:<>
     <p>將消耗 1 盆未展示的神級{name}，種下後無法取回。</p>
     <p>功德 +{fmt.format(peak?.perPlantMerit??0)}・永久靈韻 +{fmt.format(peak?.perPlantAura??0)}</p>
    </>}
    {message&&<p role="status">{message}</p>}
    <div className="farm-mountain-art-sheet-actions">
      <button type="button" disabled={busy} onClick={closeSheet}>取消</button>
      <button type="button" disabled={busy||!canAct} onClick={onConfirm}>{pendingPlant?"接續上次種植":"確認種植"}</button>
    </div>
   </> : sheet==="records" ? <>
    {!data ? <p>目前無法讀取種植紀錄。</p> : records.length===0 ? <p>尚無種植紀錄。</p> : <ul>
     {records.slice(page*4,page*4+4).map(event=><li key={event.id}>
      <strong>{names[event.species!-1]} × 1 株</strong><time dateTime={event.occurredAt}>{mountTimes.format(new Date(event.occurredAt))}</time>
      功德 +{fmt.format(event.merit)}・永久靈韻 +{fmt.format(event.permanentAura)}
     </li>)}
    </ul>}
    <div className="farm-mountain-art-sheet-actions">
     {records.length>4&&<>
      <span>{page+1} / {Math.ceil(records.length/4)}</span><button type="button" disabled={page===0} onClick={()=>setPage(p=>p-1)}>上頁</button>
      <button type="button" disabled={page*4+4>=records.length} onClick={()=>setPage(p=>p+1)}>下頁</button>
     </>}
     <button type="button" onClick={closeSheet}>關閉</button>
    </div>
   </> : <>
    <p>六座山峰各有對應的神級靈植。即使還沒有足夠盆栽，也能自由參觀各峰並查看種下一株的效益。</p>
    <p>同種神級盆栽要先在洞府展示 1 盆，才能另用 1 盆未展示的同種盆栽種植。</p>
    <p>每次種植一株，永久扎根、不可取回。不額外消耗金幣，無冷卻時間及累計種植上限。</p>
    <p>靈山功德只計入種植所得，總功德另包含捐獻等其他來源。永久靈韻為長期累積值，不計入洞府展示靈韻的120上限；洞府陳設位仍按展示盆栽靈韻解鎖。靈韻榜依原定計分規則計入合格的種植增加值。靈果收成尚未開放。</p>
    <div className="farm-mountain-art-sheet-actions">
     <button type="button" onClick={closeSheet}>關閉</button>
     {!readOnly&&onHelpEntry&&<button type="button" ref={meritEntryRef} onClick={onHelpEntry}>前往功德殿</button>}
    </div>
   </>}
  </Sheet>}
 </section>;
}
