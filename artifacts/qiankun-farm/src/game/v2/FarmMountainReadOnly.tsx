import {useEffect,useRef,useState} from "react";
import {FarmV2ApiError} from "./farmV2ApiClient";
import {FarmMountainArtwork} from "./FarmMountainArtwork";
import type {MeritWorkshopSnapshot} from "./farmV2MeritContract";
const obj=(v:unknown):Record<string,unknown>|null=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
const num=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const str=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9]\d{0,29})$/.test(v);
type MountainSnapshot=MeritWorkshopSnapshot&{plantEnabled?:true;plantMode?:"workshop"};
type Planting={pending():readonly Readonly<{species:number;requestId:string}>[];commit(species:number,requestId:string):Promise<unknown>};
export function decodeMountainReadOnly(v:unknown):MountainSnapshot|null{
 const s=obj(v), seen=new Set<number>();
 if(!s||!str(s.merit)||!str(s.permanentAura)||!Array.isArray(s.mountains)||s.mountains.length!==6||!Array.isArray(s.history))return null;
 for(const v of s.mountains){
  const m=obj(v);
  if(!m||!num(m.species)||m.species<1||m.species>6||seen.has(m.species)||typeof m.displayed!=="boolean"||
   !num(m.held)||!num(m.available)||m.available>m.held||!str(m.planted)||!num(m.perPlantMerit)||!num(m.perPlantAura))return null;
  seen.add(m.species);
 }
 for(const v of s.history){
  const m=obj(v);
  if(!m||typeof m.id!=="string"||typeof m.occurredAt!=="string"||!Number.isFinite(Date.parse(m.occurredAt))||
   (m.species!==null&&(!num(m.species)||m.species<1||m.species>6))||!num(m.merit)||!num(m.permanentAura))return null;
 }
 return v as MountainSnapshot;
}
const noop=()=>{};
/** Content only. Caller owns modal / focus; readState must be pre-authorized read-only. */
export default function FarmMountainReadOnly({onClose,readState,planting,onCommitted}:{onClose:()=>void;readState?:()=>Promise<unknown>;planting?:Planting;onCommitted?:()=>void}){
 const [species,choose]=useState(1);
 const [state,save]=useState<{loader:()=>Promise<unknown>;data:MountainSnapshot|null;missing?:boolean}|null>(null);
 const [revision,refresh]=useState(0);
 const [busy,setBusy]=useState(false);
 const inFlight=useRef(false);
 const [confirming,setConfirming]=useState(false);
 const [notice,setNotice]=useState("");
 const [intent,saveIntent]=useState<{species:number;requestId:string}|null>(null);
 useEffect(()=>{
  if(!readState)return;
  let active=true;
  void Promise.resolve().then(readState).then(decodeMountainReadOnly).then(data=>{
   if(active)save({loader:readState,data});
  },(error:unknown)=>{
   const missing=error instanceof FarmV2ApiError &&
     (error.status===404 || error.status===405 || error.code==="MOUNTAIN_READ_CLOSED" || error.code==="MOUNTAIN_AUTHORITY_UNAVAILABLE");
   if(active)save({loader:readState,data:null,missing});
  });
  return ()=>{active=false;};
 },[readState,revision]);
 const result=readState&&state?.loader===readState?state:null;
 const data=result?.data??null;
 const message=!readState||result?.missing?"靈山資料尚未接線；目前只開放參觀六峰。":
  !result?"正在查詢靈山資料…":
  !data?"無法確認靈山資料；目前只開放參觀六峰。":
  "目前可參觀六峰，未開放種植或收成。";
 const enabled=!!planting&&data?.plantEnabled===true&&data.plantMode==="workshop";
 const pending=enabled?(planting?.pending()[0]??intent):null;
 const picked=pending?.species??species;
 const choice=data?.mountains.find(entry=>entry.species===picked);
 const canSubmit=enabled&&!!(pending||(choice?.displayed&&choice.available>0));
 async function submit(){
  if(inFlight.current||!planting||!confirming||!canSubmit)return;
  inFlight.current=true;setBusy(true);setNotice("");
  try{
   const requestId=pending?.requestId??crypto.randomUUID();
   saveIntent({species:picked,requestId});
   await planting.commit(picked,requestId);
   saveIntent(null);setConfirming(false);setNotice("種植完成。");
   if(onCommitted)void Promise.resolve().then(onCommitted).catch(()=>undefined);
   save(null);refresh(n=>n+1);
  }catch(error){
   const code=error instanceof FarmV2ApiError?error.code:"";
   const rejected=["MOUNTAIN_DISPLAY_REQUIRED","MOUNTAIN_SECOND_POT_REQUIRED","MOUNTAIN_HISTORY_INCOMPLETE"].includes(code);
   if(rejected){
    saveIntent(null);setConfirming(false);save(null);refresh(n=>n+1);
    setNotice(code==="MOUNTAIN_HISTORY_INCOMPLETE"?"舊種植紀錄尚待核對，這次未種植。":"種植資格已變更，這次未扣盆栽。");
   }else{setNotice("種植結果尚待確認。再試會沿用同一筆，不會重複扣盆栽。");}
  }finally{inFlight.current=false;setBusy(false);}
 }
 return <FarmMountainArtwork readOnly={!enabled} data={data} message={notice||(enabled?"":message)} species={picked} busy={busy}
  pendingPlant={!!pending} confirming={confirming} onCancel={()=>{if(!inFlight.current)setConfirming(false);}}
  onChoose={next=>{if(!inFlight.current&&!pending&&!confirming){choose(next);setNotice("");}}}
  onRequest={()=>{if(!inFlight.current&&canSubmit){setNotice("");setConfirming(true);}}} onConfirm={()=>void submit()}
  onExit={onClose} onImageError={noop}/>;
}
