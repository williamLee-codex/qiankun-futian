import {useEffect,useRef,useState,type ReactNode} from "react";
import {Dialog, DialogContent, DialogTitle} from "@/components/ui/dialog";
import {expansionEntryNames, type FarmExpansionEntry} from "./farmV2ExpansionEntries";
import "./farmHallSceneTour.css";

const names = {heaven:"rank",merit:"merit",mountain:"mountain"} as const;
export type FarmHallVisit = {entry:FarmExpansionEntry; source:HTMLButtonElement};
type InteriorEntry=Exclude<FarmExpansionEntry,"terrace">;
const doors:Record<InteriorEntry,string>={heaven:"天道榜冊",merit:"功德殿功能",mountain:"靈山六峰"};
const commerceLabels = { fruitShop: "仙果寶閣", treasureDisplay: "仙緣珍藏", grid: "仙緣梯田", chests: "天工寶箱" } as const;
export type FarmTerraceCommerceInteriors = Partial<Record<keyof typeof commerceLabels,(back:()=>void)=>ReactNode>>;
export type FarmHallInteriors=Partial<Record<InteriorEntry,(onReturnToExterior:()=>void)=>ReactNode>>;

function HallInterior({label,back,children,terraceGrid=false}:{label:string;back:()=>void;children:ReactNode;terraceGrid?:boolean}) {
  const room=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=room.current;
    if(!dialog)return;
    if(typeof dialog.showModal==="function")dialog.showModal();
    else dialog.setAttribute("open","");
    return()=>{if(dialog.open&&typeof dialog.close==="function")dialog.close();};
  },[]);
  return <dialog className="farm-v2-hall-interior" data-terrace-grid={terraceGrid ? "yes" : undefined} aria-label={label} ref={room}
    onCancel={event=>{if(event.target===event.currentTarget){event.preventDefault();back();}}}>
    {children}
  </dialog>;
}

export function FarmHallSceneTour({visit,onReturn,interiors,commerce,terraceWrites=false,backRef}:{
  visit:FarmHallVisit;onReturn:()=>void;interiors?:FarmHallInteriors;commerce?:FarmTerraceCommerceInteriors;terraceWrites?:boolean;backRef?:{current:(()=>void | false)|null};
}) {
  const [inside,setInside]=useState(false);
  const [commerceDoor,setCommerceDoor]=useState<keyof typeof commerceLabels|null>(null);
  const opening=useRef(false);
  const returning=useRef(false);
  const door=useRef<HTMLButtonElement>(null);
  const visitId=visit.entry;
  const mountain=visitId==="mountain";
  const label=visitId!=="terrace"?doors[visitId]:commerceDoor?commerceLabels[commerceDoor]:undefined;
  const interior=visitId!=="terrace"?interiors?.[visitId]:commerceDoor?commerce?.[commerceDoor]:undefined;
  const title=mountain?"靈山":expansionEntryNames[visitId];
  const stem=visitId==="terrace"?null:(import.meta.env.BASE_URL??"/")+"images/farm/halls/"+names[visitId];
  const description=mountain?"farm-v2-mountain-guide":visitId==="terrace"?"farm-v2-terrace-entry-status":undefined;
  const backToExterior = () => { opening.current=false; returning.current=true; setInside(false); };
  useEffect(() => {
    if (!backRef || !inside || !interior || !label) return;
    const close = () => { backToExterior(); return false as const; };
    backRef.current = close;
    return () => { if (backRef.current === close) backRef.current = null; };
  }, [backRef, inside, interior, label]);
  if(inside&&interior&&label) {
    return <HallInterior label={label} back={backToExterior} terraceGrid={visitId==="terrace" && commerceDoor==="grid"}>{interior(backToExterior)}</HallInterior>;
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
          {visitId!=="terrace"&&interior&&<button type="button" aria-haspopup="dialog" ref={door}
            onClick={()=>{opening.current=true;setInside(true);}}>{label}</button>}
          {visitId==="terrace"&&(Object.keys(commerceLabels) as (keyof typeof commerceLabels)[]).map(key =>
            commerce?.[key]&&<button type="button" aria-haspopup="dialog" key={key}
              ref={node=>{if(commerceDoor===key) door.current=node;}}
              onClick={event=>{door.current=event.currentTarget;opening.current=true;setCommerceDoor(key);setInside(true);}}>
              {commerceLabels[key]}
            </button>)}
          <button type="button" onClick={onReturn}>返回福田</button>
        </div>
      </div>
      {mountain&&<div className="farm-v2-mountain-guide" id="farm-v2-mountain-guide">
        <strong>目前可參觀靈山，種植尚未開放。</strong>
        <p>開放後，同品種至少持有兩盆神級盆栽才可種植；種下後永久留在靈山，不能取回。</p>
      </div>}
      {visitId==="terrace"&&<div className="farm-v2-mountain-guide" id="farm-v2-terrace-entry-status">
        <strong>{terraceWrites ? "仙緣梯田已開放，請從梯田入口進入。" : commerce?.grid ? "仙緣梯田提供唯讀查詢，尚未開放開荒。" : "仙緣梯田組隊與開荒尚未開放。"}</strong>
        <p>開放後，可與仙友組隊開荒、引水灌溉並收穫仙果。</p>
      </div>}
      {visitId==="terrace"&&<picture className="farm-v2-terrace-door-art">
        <source media="(max-width: 767px)" srcSet={(import.meta.env.BASE_URL??"/")+"images/farm/mountain-terrace/mobile-v2.webp"}/>
        <img src={(import.meta.env.BASE_URL??"/")+"images/farm/mountain-terrace/desktop-v2.webp"} alt="" decoding="async" draggable={false}/>
      </picture>}
      {stem&&<picture>
        <source media="(max-width:767px)" width={941} height={1672} srcSet={stem+"-mobile.webp"}/>
        <img width={1672} height={941} src={stem+"-desktop.webp"} alt={title+"場景"} decoding="async" draggable={false}/>
      </picture>}
    </DialogContent>
  </Dialog>;
}
