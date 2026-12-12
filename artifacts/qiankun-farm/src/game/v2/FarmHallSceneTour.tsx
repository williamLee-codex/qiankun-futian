import {Dialog, DialogContent, DialogTitle} from "@/components/ui/dialog";
import {expansionEntryNames, type FarmExpansionEntry} from "./farmV2ExpansionEntries";
import "./farmHallSceneTour.css";

const names = {heaven:"rank",merit:"merit",mountain:"mountain"} as const;
export type FarmHallVisit = {entry:FarmExpansionEntry; source:HTMLButtonElement};
export function FarmHallSceneTour({visit,onReturn}:{visit:FarmHallVisit;onReturn:()=>void}) {
  const label=expansionEntryNames[visit.entry];
  const stem=(import.meta.env.BASE_URL??"/")+"images/farm/halls/"+names[visit.entry];
  return <Dialog open onOpenChange={open=>{if(!open)onReturn();}}>
    <DialogContent aria-describedby={undefined} className="farm-v2-hall-tour [&>button.absolute]:hidden" data-hall={visit.entry}
      onCloseAutoFocus={event=>{
        event.preventDefault();
        if(visit.source.isConnected) visit.source.focus({preventScroll:true});
      }}>
      <div className="farm-v2-hall-tour-heading">
        <DialogTitle>{label}</DialogTitle>
        <button type="button" onClick={onReturn}>返回福田</button>
      </div>
      <picture>
        <source media="(max-width:767px)" width={941} height={1672} srcSet={stem+"-mobile.webp"}/>
        <img width={1672} height={941} src={stem+"-desktop.webp"} alt={label+"場景"} decoding="async" draggable={false}/>
      </picture>
    </DialogContent>
  </Dialog>;
}
