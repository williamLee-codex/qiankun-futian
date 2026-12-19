import {useEffect,useRef,useState,type ReactNode} from "react";
import {Dialog, DialogContent, DialogTitle} from "@/components/ui/dialog";
import {expansionEntryNames, type FarmExpansionEntry} from "./farmV2ExpansionEntries";
import {TiangongSceneBackdrop} from "./TiangongSceneBackdrop";
import "./farmHallSceneTour.css";

const names = {heaven:"rank",merit:"merit",mountain:"mountain"} as const;
export type FarmHallVisit = {entry:FarmExpansionEntry; source:HTMLButtonElement};
type InteriorEntry=FarmExpansionEntry;
const doors:Record<InteriorEntry,string>={heaven:"天道榜冊",merit:"功德殿功能",mountain:"靈山六峰",terrace:"天工仙境功能"};
export type FarmHallInteriors=Partial<Record<InteriorEntry,(onReturnToExterior:()=>void)=>ReactNode>>;

function HallInterior({label,back,children}:{label:string;back:()=>void;children:ReactNode}) {
  const room=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=room.current;
    if(!dialog)return;
    if(typeof dialog.showModal==="function")dialog.showModal();
    else dialog.setAttribute("open","");
    return()=>{if(dialog.open&&typeof dialog.close==="function")dialog.close();};
  },[]);
  return <dialog className="farm-v2-hall-interior" aria-label={label} ref={room}
    onCancel={event=>{if(event.target===event.currentTarget){event.preventDefault();back();}}}>
    {children}
  </dialog>;
}

export function FarmHallSceneTour({visit,onReturn,interiors,backRef}:{
  visit:FarmHallVisit;onReturn:()=>void;interiors?:FarmHallInteriors;backRef?:{current:(()=>void | false)|null};
}) {
  const [inside,setInside]=useState(false);
  const opening=useRef(false);
  const returning=useRef(false);
  const door=useRef<HTMLButtonElement>(null);
  const visitId=visit.entry;
  const mountain=visitId==="mountain";
  const label=doors[visitId];
  const interior=interiors?.[visitId];
  const title=mountain?"靈山":expansionEntryNames[visitId];
  const stem=visitId==="terrace"?null:(import.meta.env.BASE_URL??"/")+"images/farm/halls/"+names[visitId];
  const description=mountain?"farm-v2-mountain-guide":visitId==="terrace"&&!interior?"farm-v2-terrace-entry-status":undefined;
  const backToExterior = () => { opening.current=false; returning.current=true; setInside(false); };
  useEffect(() => {
    if (!backRef || !inside || !interior || !label) return;
    const close = () => { backToExterior(); return false as const; };
    backRef.current = close;
    return () => { if (backRef.current === close) backRef.current = null; };
  }, [backRef, inside, interior, label]);
  if(inside&&interior&&label) {
    const back=()=>{opening.current=false;returning.current=true;setInside(false);};
    return <HallInterior label={label} back={backToExterior}>{interior(backToExterior)}</HallInterior>;
  }
  return <Dialog open onOpenChange={open=>{if(!open)onReturn();}}>
    <DialogContent aria-describedby={description} className="farm-v2-hall-tour [&>button.absolute]:hidden" data-hall={visitId}
      onOpenAutoFocus={event=>{
        if(returning.current&&door.current){
          event.preventDefault();
          returning.current=false;
          door.current.focus({preventScroll:true});
        }
      }}
      onCloseAutoFocus={event=>{
        event.preventDefault();
        if(!opening.current&&visit.source.isConnected) visit.source.focus({preventScroll:true});
      }}>
      <div className="farm-v2-hall-tour-heading">
        <DialogTitle>{title}</DialogTitle>
        <div className="farm-v2-hall-tour-actions">
          {interior&&<button type="button" aria-haspopup="dialog" ref={door}
            onClick={()=>{opening.current=true;setInside(true);}}>{label}</button>}
          <button type="button" onClick={onReturn}>返回福田</button>
        </div>
      </div>
      {mountain&&<div className="farm-v2-mountain-guide" id="farm-v2-mountain-guide">
        <strong>目前可參觀靈山，種植尚未開放。</strong>
        <p>開放後，同品種至少持有兩盆神級盆栽才可種植；種下後永久留在靈山，不能取回。</p>
      </div>}
      {stem&&<picture>
        <source media="(max-width:767px)" width={941} height={1672} srcSet={stem+"-mobile.webp"}/>
        <img width={1672} height={941} src={stem+"-desktop.webp"} alt={title+"場景"} decoding="async" draggable={false}/>
      </picture>}
      {visitId==="terrace"&&<TiangongSceneBackdrop scene="TG-01" className="farm-v2-hall-tour-scene"/>}
      {visitId==="terrace"&&!interior&&<div className="farm-v2-mountain-guide" id="farm-v2-terrace-entry-status">
        <strong>天工仙境尚未開啟。</strong>
        <p>伺服器目前未提供仙緣梯田、天工寶箱或仙果寶閣權限，開啟後可直接進入。</p>
      </div>}
    </DialogContent>
  </Dialog>;
}
