import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {FarmFriendsRosterPanel} from "./FarmFriendsRosterPanel";
import {FarmSceneInteractionLayer} from "./FarmSceneInteractionLayer";
import {mapServerLands} from "./farmV2SceneAdapter";
import {emptyReleasedFriends,readReleasedFriendsData} from "./farmReleasedFriendsData";
import {sliceFriendsPage,type FarmFriendsRosterData} from "./friendsRosterModel";
import {readReleasedRosterStatus,attachReleasedStatus,type ReleasedRosterStatus} from "./farmReleasedRosterStatus";
import type {FarmV2PublicCave} from "./publicCave";
import {friendBatchRequired,bindOneClickProofRoster,friendProofReason,type FriendActionKind,type FriendOneClickProofTransport} from "./farmFriendProofContract";
import "./farmFriendsReleasedEntry.css";

type Props={load:()=>Promise<unknown>;loadStatus?:(ids:readonly string[])=>Promise<unknown>;visit:(id:string,recordVisit?:boolean)=>Promise<FarmV2PublicCave>;onClose:()=>void;proof?:FriendOneClickProofTransport};
type Visit={id:string;scene:FarmV2PublicCave};
const preview="(min-width:768px)";
export default function FarmFriendsReleasedEntry({load,loadStatus,visit,onClose,proof}:Props){
 const room=useRef<HTMLDialogElement>(null);
 const list=useRef<HTMLElement>(null);
 const mounted=useRef(false);
 const attempt=useRef(0),visiting=useRef(false),sending=useRef(false),returnTo=useRef<string|null>(null);
 const [mobile,device]=useState(()=>typeof window!=="undefined"&&!matchMedia(preview).matches);
 const [generation,refresh]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState("");
 const [roster,setRoster]=useState<{g:number;data:FarmFriendsRosterData|null}|null>(null);
 // A 404 means the release flag is off, not that the read failed; the retry
 // button cannot help until the flag flips, so the wording must differ.
 const [unreleased,setUnreleased]=useState(false);
 const [cave,setCave]=useState<Visit|null>(null);
 const [loadingCave,setLoadingCave]=useState(false), [notice,setNotice]=useState(""),[actionBusy,setActionBusy]=useState(false);
 const settled=roster?.g===generation, data=settled?roster.data:null;
 const [status,setStatus]=useState<{key:string;value:ReleasedRosterStatus}|null>(null);
 const visible=data&&!cave?sliceFriendsPage(data.friends,{mode:mobile?"mobile":"desktop",page,query}).rows.map(row=>row.id).join(","):"";
 const statusKey=generation+":"+visible;
 useEffect(()=>{
  const d=room.current; if(d&&!d.open){if(typeof d.showModal==="function")d.showModal();else d.setAttribute("open","");}
  mounted.current=true;
  const mq=matchMedia(preview), sync=()=>device(!mq.matches);sync();mq.addEventListener("change",sync);
  return()=>{mounted.current=false;attempt.current++;mq.removeEventListener("change",sync);if(d?.open&&typeof d.close==="function")d.close();};
 },[]);
 useEffect(()=>{
  let live=true;
  void Promise.resolve().then(load).then(raw=>readReleasedFriendsData(raw)).then(async result=>{
    if(!proof)return result;
    try{return bindOneClickProofRoster(result,await proof.read(),proof.pending());}
    catch{return result;}
  }).then(
    result=>{if(live){setUnreleased(false);setRoster({g:generation,data:result});}},
    cause=>{if(live){setUnreleased((cause as {status?:unknown})?.status===404);setRoster({g:generation,data:null});}},
  );
  return()=>{live=false;};
 },[load,generation,proof]);
 useEffect(()=>{
  if(!loadStatus||!visible)return;
  const requested=visible.split(",");
  let active=true;
  void Promise.resolve().then(()=>loadStatus(requested)).then(value=>readReleasedRosterStatus(value,requested)).then(
   value=>{if(active)setStatus({key:statusKey,value});},
   ()=>{if(active)setStatus(null);},
  );
  return()=>{active=false;};
 },[loadStatus,visible,statusKey]);
 useLayoutEffect(()=>{
  if(cave||!returnTo.current)return;
  const id=returnTo.current;returnTo.current=null;
  const target=list.current?.querySelector<HTMLButtonElement>(`[data-friend-cave-id="${id}"]`)
     ??list.current?.querySelector<HTMLInputElement>('input[type="search"]');
  target?.focus({preventScroll:true});
 },[cave]);
 async function openCave(id:string) {
  if(visiting.current||!data?.friends.some(f=>f.id===id))return;
  visiting.current=true;setLoadingCave(true);setNotice("");
  const request=++attempt.current;
  try {
   const scene=await visit(id,true);
   if(!mounted.current||attempt.current!==request)return;
   if(scene.ownerId?.toLowerCase()!==id||scene.readOnly!==true)throw new Error("FARM_CAVE_UNAVAILABLE");
   mapServerLands(scene.lands);
   setCave({id,scene});
  } catch {
   if(mounted.current&&attempt.current===request)setNotice("暫時無法拜訪這位仙友，請再試一次。");
  } finally {
   if(mounted.current&&attempt.current===request){visiting.current=false;setLoadingCave(false);}
  }
 }
 async function oneClick(id:string,kind:FriendActionKind) {
  const original=data?.friends.find(f=>f.id===id);
  const row=original&&attachReleasedStatus(original,status?.key===statusKey?status.value:undefined);
  const allowed=!!row&&row.farmerActive===false&&(kind==="BORROW"?(row.canBorrow||row.canRecoverBorrow):(row.canAssist||row.canRecoverAssist));
  if(!proof||!allowed||sending.current||visiting.current)return;
  sending.current=true;setActionBusy(true);setNotice("");
  const label=kind==="BORROW"?"借運":"協助收成";
  try{
   const receipt=await proof.act(id,kind);
   if(mounted.current)setNotice(receipt.successful?
      label+"完成："+receipt.landIds.map(n=>"第 "+n+" 田").join("、")+"。":
      label+"未成功，未扣次數。");
  }catch(error){
   if(mounted.current)setNotice(friendProofReason((error as {code?:unknown})?.code)??
     label+"結果尚未確認，請用「查核」重試原操作。");
  }finally{
   sending.current=false;
   if(mounted.current){setActionBusy(false);refresh(n=>n+1);}
  }
 }
 async function batch(kind:FriendActionKind) {
  const transport=proof?.batch;
  if(!transport||sending.current||visiting.current||
     (!transport.pending(kind)&&(data?.batchUnlock?.effectiveFriendCount??data?.friends.length??0)<friendBatchRequired[kind]))return;
  sending.current=true;setActionBusy(true);setNotice("");
  try{
   const r=await transport.act(kind);
   const counts=`成功 ${r.successful}、跳過 ${r.skipped}、失敗 ${r.failed}、待確認 ${r.pending}`;
   if(mounted.current)setNotice(r.status==="complete"?counts+"。":counts+"。"+
     (r.blocked?"有效好友未達門檻，達標後可查核原批次。":r.status==="expired"?
       "已跨日，原批次不會再執行。":"結果未齊，請查核原批次。"));
  }catch(error){
   if(mounted.current)setNotice((error as {code?:unknown})?.code==="FRIEND_BATCH_LOCKED"?
     "有效好友未達門檻，已更新名冊。":"結果尚未確認，請查核原批次。");
  }finally{
   sending.current=false;
   if(mounted.current){setActionBusy(false);refresh(n=>n+1);}
  }
 }
 function back(){
  if(sending.current)return;
  if(cave){returnTo.current=cave.id;setCave(null);return;}
  attempt.current++;onClose();
 }
 const message=!settled?"正在讀取仙友名冊":!data?(unreleased?"仙友名冊尚未開放。":"名冊暫時無法讀取，請重新讀取。"):
  loadingCave?"正在開啟好友洞府":actionBusy?"正在等待交易回執":notice||
    (!data.friends.length?"目前沒有雙向仙友。":proof?
      data.operationDailyLimit===null?"尚未核對借運與協助次數。":"可對個別仙友借運或協助收成。":
      "可拜訪洞府；借運與協助收成尚未開放。");
 if(typeof document==="undefined")return null;
 // Keep the visiting cave out of the own-farm cave visibility selector.
 return createPortal(<dialog ref={room} className="farm-friends-released-shell" data-released-cave={cave?true:undefined} aria-label={cave?"好友洞府":"仙緣閣"}
  onCancel={event=>{if(event.currentTarget===event.target){event.preventDefault();back();}}}>
  {cave?<section className="farm-friends-visited-scene" aria-label="好友洞府（唯讀）">
    <FarmSceneInteractionLayer plots={mapServerLands(cave.scene.lands)} state={cave.scene}
      ownerLabel="好友洞府" readOnly startInCave busy={false} onReturnHome={back} caveReturnLabel="返回仙緣閣"/>
   </section>:<FarmFriendsRosterPanel panelRef={list} data={data??emptyReleasedFriends} mode={mobile?"mobile":"desktop"}
   batch={proof?.batch?{act:kind=>void batch(kind),pending:proof.batch.pending}:undefined}
   verifiedStatusById={status?.key===statusKey?status.value:undefined}
   query={query} page={page} busy={!settled||loadingCave||actionBusy} statsVerified={!!data} statusMessage={message}
   onAction={(id,kind)=>{if(kind==="cave")void openCave(id);else void oneClick(id,kind);}} onClose={back}
   onPage={setPage} onSearch={value=>{setPage(1);setQuery(value);}}
   onRefresh={()=>{setNotice("");refresh(n=>n+1);}}/>}
 </dialog>,document.body);
}
