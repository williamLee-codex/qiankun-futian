import {useEffect,useState} from "react";
import {FarmV2ApiError} from "./farmV2ApiClient";
import {FarmMountainArtwork} from "./FarmMountainArtwork";
import type {MeritWorkshopSnapshot} from "./farmV2MeritContract";
const obj=(v:unknown):Record<string,unknown>|null=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
const num=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const str=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9]\d{0,29})$/.test(v);
export function decodeMountainReadOnly(v:unknown):MeritWorkshopSnapshot|null{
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
 return v as MeritWorkshopSnapshot;
}
const noop=()=>{};
/** Content only. Caller owns modal / focus; readState must be pre-authorized read-only. */
export default function FarmMountainReadOnly({onClose,readState}:{onClose:()=>void;readState?:()=>Promise<unknown>}){
 const [species,choose]=useState(1);
 const [state,save]=useState<{loader:()=>Promise<unknown>;data:MeritWorkshopSnapshot|null;missing?:boolean}|null>(null);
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
 },[readState]);
 const result=readState&&state?.loader===readState?state:null;
 const data=result?.data??null;
 const message=!readState||result?.missing?"靈山資料尚未接線；目前只開放參觀六峰。":
  !result?"正在查詢靈山資料…":
  !data?"無法確認靈山資料；目前只開放參觀六峰。":
  "目前可參觀六峰，未開放種植或收成。";
 return <FarmMountainArtwork readOnly data={data} message={message} species={species} busy={false}
  pendingPlant={false} confirming={false} onCancel={noop} onChoose={choose} onRequest={noop} onConfirm={noop} onExit={onClose} onHelpEntry={noop} onImageError={noop}/>;
}
