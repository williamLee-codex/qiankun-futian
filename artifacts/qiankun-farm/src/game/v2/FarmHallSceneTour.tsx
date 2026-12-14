import {Dialog, DialogContent, DialogTitle} from "@/components/ui/dialog";
import {expansionEntryNames, type FarmExpansionEntry} from "./farmV2ExpansionEntries";
import "./farmHallSceneTour.css";

const names = {heaven:"rank",merit:"merit",mountain:"mountain"} as const;
export type FarmHallVisit = {entry:FarmExpansionEntry; source:HTMLButtonElement};
export function FarmHallSceneTour({visit,onReturn}:{visit:FarmHallVisit;onReturn:()=>void}) {
  const visitId=visit.entry;
  const mountain=visitId==="mountain";
  const title=mountain?"靈山":expansionEntryNames[visitId];
  const stem=visitId==="terrace"?null:(import.meta.env.BASE_URL??"/")+"images/farm/halls/"+names[visitId];
  const description=mountain?"farm-v2-mountain-guide":visitId==="terrace"?"farm-v2-terrace-entry-status":undefined;
  return <Dialog open onOpenChange={open=>{if(!open)onReturn();}}>
    <DialogContent aria-describedby={description} className="farm-v2-hall-tour [&>button.absolute]:hidden" data-hall={visitId}
      onCloseAutoFocus={event=>{
        event.preventDefault();
        if(visit.source.isConnected) visit.source.focus({preventScroll:true});
      }}>
      <div className="farm-v2-hall-tour-heading">
        <DialogTitle>{title}</DialogTitle>
        <button type="button" onClick={onReturn}>返回福田</button>
      </div>
      {mountain&&<div className="farm-v2-mountain-guide" id="farm-v2-mountain-guide">
        <strong>目前可參觀靈山，種植尚未開放。</strong>
        <p>開放後，同品種至少持有兩盆神級盆栽才可種植；種下後永久留在靈山，不能取回。</p>
      </div>}
      {visitId==="terrace"&&<div className="farm-v2-mountain-guide" id="farm-v2-terrace-entry-status">
        <strong>仙緣梯田尚未開放。</strong>
        <p>開放後，可與仙友組隊開荒、引水灌溉並收穫仙果。</p>
      </div>}
      {stem&&<picture>
        <source media="(max-width:767px)" width={941} height={1672} srcSet={stem+"-mobile.webp"}/>
        <img width={1672} height={941} src={stem+"-desktop.webp"} alt={title+"場景"} decoding="async" draggable={false}/>
      </picture>}
    </DialogContent>
  </Dialog>;
}
