import {useEffect,useRef,useState,type ReactNode} from "react";
import {Dialog, DialogContent, DialogTitle} from "@/components/ui/dialog";
import {expansionEntryNames, type FarmExpansionEntry} from "./farmV2ExpansionEntries";
import {TiangongSceneBackdrop} from "./TiangongSceneBackdrop";
import "./farmHallSceneTour.css";

const names = {heaven:"rank",merit:"merit",mountain:"mountain"} as const;
export type FarmHallVisit = {entry:FarmExpansionEntry; source:HTMLButtonElement};
type InteriorEntry=Exclude<FarmExpansionEntry,"terrace">;
const doors:Record<InteriorEntry,string>={heaven:"天道榜冊",merit:"功德殿功能",mountain:"靈山六峰"};
const commerceLabels={fruitShop:"仙果寶閣",treasureDisplay:"仙緣珍藏"} as const;
type CommerceDoor=keyof typeof commerceLabels;
export type FarmTerraceCommerceInteriors=Partial<Record<CommerceDoor,(back:()=>void)=>ReactNode>>;
export type FarmHallInteriors=Partial<Record<FarmExpansionEntry,(onReturnToExterior:()=>void)=>ReactNode>>;

function HallInterior({label,back,children,hall}:{label:string;back:()=>void;children:ReactNode;hall?:FarmExpansionEntry}) {
  const room=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=room.current;
    if(!dialog)return;
    if(typeof dialog.showModal==="function")dialog.showModal();
    else dialog.setAttribute("open","");
    return()=>{if(dialog.open&&typeof dialog.close==="function")dialog.close();};
  },[]);
  return <dialog className="farm-v2-hall-interior" data-hall={hall} aria-label={label} ref={room}
    onCancel={event=>{if(event.target===event.currentTarget){event.preventDefault();back();}}}>
    {children}
  </dialog>;
}

export function FarmHallSceneTour({visit,onReturn,interiors,commerce,terraceDoorLabel="建立隊伍",mountainDataConnected=false,backRef}:{
  visit:FarmHallVisit;onReturn:()=>void;interiors?:FarmHallInteriors;commerce?:FarmTerraceCommerceInteriors;terraceDoorLabel?:string;mountainDataConnected?:boolean;backRef?:{current:(()=>void | false)|null};
}) {
  const [inside,setInside]=useState(false);
  const [commerceDoor,setCommerceDoor]=useState<CommerceDoor|null>(null);
  const commerceButtons=useRef<Partial<Record<CommerceDoor,HTMLButtonElement|null>>>({});
  const opening=useRef(false);
  const returning=useRef(false);
  const door=useRef<HTMLButtonElement>(null);
  const visitId=visit.entry;
  const mountain=visitId==="mountain";
  const primaryInterior=interiors?.[visitId];
  const primaryLabel=visitId!=="terrace"?doors[visitId]:(primaryInterior ? terraceDoorLabel : undefined);
  const selectedCommerce=visitId==="terrace" ? commerceDoor : null;
  const label=selectedCommerce?commerceLabels[selectedCommerce]:primaryLabel;
  const interior=selectedCommerce?commerce?.[selectedCommerce]:primaryInterior;
  const title=mountain?"靈山":expansionEntryNames[visitId];
  const stem=visitId==="terrace"?null:(import.meta.env.BASE_URL??"/")+"images/farm/halls/"+names[visitId];
  const description=mountain?"farm-v2-mountain-guide":visitId==="terrace"&&!primaryInterior?"farm-v2-terrace-entry-status":undefined;
  const backToExterior = () => { opening.current=false; returning.current=true; setInside(false); };
  useEffect(() => {
    if (!backRef || !inside || !interior || !label) return;
    const close = () => { backToExterior(); return false as const; };
    backRef.current = close;
    return () => { if (backRef.current === close) backRef.current = null; };
  }, [backRef, inside, interior, label]);
  if(inside&&interior&&label) {
    const back=()=>{opening.current=false;returning.current=true;setInside(false);};
    return <HallInterior label={label} back={backToExterior} hall={visitId}>{selectedCommerce ? <TiangongSceneBackdrop scene={selectedCommerce==="fruitShop"?"TG-10":"TG-11"}>{interior(backToExterior)}</TiangongSceneBackdrop> : interior(backToExterior)}</HallInterior>;
  }
  return <Dialog open onOpenChange={open=>{if(!open)onReturn();}}>
    <DialogContent aria-describedby={description} className="farm-v2-hall-tour [&>button.absolute]:hidden" data-hall={visitId}
      onOpenAutoFocus={event=>{
        const trigger=selectedCommerce?commerceButtons.current[selectedCommerce]:door.current;
        if(returning.current&&trigger){
          event.preventDefault();
          returning.current=false;
          trigger.focus({preventScroll:true});
        }
      }}
      onCloseAutoFocus={event=>{
        event.preventDefault();
        if(!opening.current&&visit.source.isConnected) visit.source.focus({preventScroll:true});
      }}>
      <div className="farm-v2-hall-tour-heading">
        <DialogTitle>{title}</DialogTitle>
        <div className="farm-v2-hall-tour-actions">
          {primaryInterior&&<button type="button" aria-haspopup="dialog" ref={door}
            onClick={()=>{setCommerceDoor(null);opening.current=true;setInside(true);}}>{primaryLabel}</button>}
          {visitId==="terrace"&&(Object.keys(commerceLabels) as CommerceDoor[]).map(key=>
            commerce?.[key]&&<button type="button" aria-haspopup="dialog" key={key}
              ref={node=>{commerceButtons.current[key]=node;}}
              onClick={()=>{setCommerceDoor(key);opening.current=true;setInside(true);}}>{commerceLabels[key]}</button>)}
          <button type="button" onClick={onReturn}>返回福田</button>
        </div>
      </div>
      {mountain&&<div className="farm-v2-mountain-guide" id="farm-v2-mountain-guide">
        <strong>{mountainDataConnected?"進入靈山六峰查看即時種植資格。":"目前可參觀靈山，種植尚未開放。"}</strong>
        <p>{mountainDataConnected?"":"開放後，"}同品種至少持有兩盆神級盆栽才可種植；種下後永久留在靈山，不能取回。</p>
      </div>}
      {visitId==="terrace"&&!primaryInterior&&<div className="farm-v2-mountain-guide" id="farm-v2-terrace-entry-status">
        <strong>{commerce?.fruitShop||commerce?.treasureDisplay?"仙緣梯田組隊與開荒尚未開放。":"仙緣梯田尚未開放。"}</strong>
        <p>開放後，可與仙友組隊開荒、引水灌溉並收穫仙果。</p>
      </div>}
      {visitId==="terrace"&&<TiangongSceneBackdrop scene="TG-01" className="farm-v2-hall-tour-scene"/>}
      {stem&&<picture>
        <source media="(max-width:767px)" width={941} height={1672} srcSet={stem+"-mobile.webp"}/>
        <img width={1672} height={941} src={stem+"-desktop.webp"} alt={title+"場景"} decoding="async" draggable={false}/>
      </picture>}
    </DialogContent>
  </Dialog>;
}
