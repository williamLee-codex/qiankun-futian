import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {FarmFriendsRosterPanel} from "./FarmFriendsRosterPanel";
import {FarmSceneInteractionLayer} from "./FarmSceneInteractionLayer";
import {mapServerLands} from "./farmV2SceneAdapter";
import {emptyReleasedFriends,readReleasedFriendsData} from "./farmReleasedFriendsData";
import {sliceFriendsPage,type FarmFriendsRosterData} from "./friendsRosterModel";
import {readReleasedRosterStatus,type ReleasedRosterStatus} from "./farmReleasedRosterStatus";
import type {FriendsRosterViewerMetrics} from "./friendsRosterViewerMetrics";
import type {FarmV2PublicCave} from "./publicCave";
import {releasedFriendBatchThreshold,type ReleasedFriendBatchJournal,type ReleasedFriendBatchKind} from "./farmReleasedFriendBatchTransport";
import "./farmFriendsReleasedEntry.css";

import type {RankPanelTransport} from "./farmV2RankReadContract";

type InviteStatus={status:string;enabled:boolean;invited:number;limit:number};
type Props={inviteStatus?:()=>Promise<InviteStatus>;inviteAll?:()=>Promise<{status:string;sent:number;invited:number;limit:number}>;rankTransport?:RankPanelTransport;load:()=>Promise<unknown>;loadStatus?:(ids:readonly string[])=>Promise<unknown>;visit:(id:string,recordVisit?:boolean)=>Promise<FarmV2PublicCave>;onClose:()=>void;batch?:ReleasedFriendBatchJournal;viewerMetrics?:FriendsRosterViewerMetrics;refreshAssets?:()=>Promise<boolean>};
type Visit={id:string;scene:FarmV2PublicCave};
const preview="(min-width:768px)";
export default function FarmFriendsReleasedEntry({load,loadStatus,inviteStatus,inviteAll,visit,onClose,batch,viewerMetrics,refreshAssets,rankTransport}:Props){
 const room=useRef<HTMLDialogElement>(null);
 const list=useRef<HTMLElement>(null);
 const mounted=useRef(false);
 const attempt=useRef(0),visiting=useRef(false),returnTo=useRef<string|null>(null);
 const [mobile,device]=useState(()=>typeof window!=="undefined"&&!matchMedia(preview).matches);
 const [generation,refresh]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState("");
 const [roster,setRoster]=useState<{g:number;data:FarmFriendsRosterData|null}|null>(null);
 const sending=useRef(false);
 const [batchBusy,setBatchBusy]=useState(false);
 const [batchChecks,setBatchChecks]=useState<Partial<Record<ReleasedFriendBatchKind,{ready:boolean;saved:boolean}>>>({});
 const [cave,setCave]=useState<Visit|null>(null);
 const [loadingCave,setLoadingCave]=useState(false), [notice,setNotice]=useState("");
 const [inviteState,setInviteState]=useState<{g:number;value:InviteStatus}|null>(null);
 const settled=roster?.g===generation, baseData=settled?roster.data:null;
 const iv=inviteState?.g===generation?inviteState.value:null;
 const data=useMemo(()=>baseData?{...baseData,invited:iv?.invited??null,invitationEnabled:Boolean(iv?.enabled&&iv.invited<iv.limit&&inviteAll&&baseData.friends.length)}:null,[baseData,iv,inviteAll]);
 const [status,setStatus]=useState<{key:string;value:ReleasedRosterStatus}|null>(null);
 const pageSize=mobile?3:8;
 const visible=data&&!cave?sliceFriendsPage(data.friends,{mode:mobile?"mobile":"desktop",page,query,pageSize}).rows.map(row=>row.id).join(","):"";
 const statusKey=generation+":"+visible;
 useEffect(()=>{
  const d=room.current; if(d&&!d.open){if(typeof d.showModal==="function")d.showModal();else d.setAttribute("open","");}
  mounted.current=true;
  const mq=matchMedia(preview), sync=()=>device(!mq.matches);sync();mq.addEventListener("change",sync);
  return()=>{mounted.current=false;attempt.current++;mq.removeEventListener("change",sync);if(d?.open&&typeof d.close==="function")d.close();};
 },[]);
 useEffect(()=>{
  let live=true;
  void Promise.resolve().then(load).then(raw=>readReleasedFriendsData(raw)).then(
    result=>{if(live)setRoster({g:generation,data:result});},
    ()=>{if(live)setRoster({g:generation,data:null});},
  );
  return()=>{live=false;};
 },[load,generation]);
 useEffect(()=>{
  if(!inviteStatus)return;
  let live=true;
  void inviteStatus().then(value=>{
    if(!live)return;
    if(value?.status!=="ready"||typeof value.enabled!=="boolean"||!Number.isSafeInteger(value.invited)||value.invited<0||!Number.isSafeInteger(value.limit)||value.limit<0){setInviteState(null);return;}
    setInviteState({g:generation,value});
  },()=>{if(live)setInviteState(null)});
  return()=>{live=false;};
 },[inviteStatus,generation]);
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
 useEffect(()=>{
  let live=true;
  setBatchChecks({});
  if(!batch||!data||cave)return;
  for(const kind of ["ASSIST","BORROW"] as const)void batch.inspect(kind).then(({requestId,result})=>{
    if(live)setBatchChecks(current=>({...current,[kind]:{ready:result.status!=="unavailable",saved:requestId!==null}}));
  },()=>{});
  return()=>{live=false;};
 },[batch,data,cave]);
 async function applyBatch(kind:ReleasedFriendBatchKind){
  if(!batch||!data||batchChecks[kind]?.ready!==true||sending.current||visiting.current)return;
  const eligible=data.friends.length>=releasedFriendBatchThreshold[kind];
  if(!eligible&&!batchChecks[kind]?.saved)return;
  const label=kind==="ASSIST"?"一鍵協助收成":"一鍵借運";
  if(eligible&&!window.confirm(batchChecks[kind]?.saved?"確認續辦原本的批次交易？":"確認執行"+label+"？"))return;
  sending.current=true;setBatchBusy(true);
  try {
   const {requestId,result}=await (eligible?batch.submit(kind):batch.inspect(kind));
   if(result.status==="complete"||result.status==="expired"){
    // Preserve the same pending intent until the authoritative assets refresh.
    const refreshed=await refreshAssets?.().catch(()=>false);
    if(refreshed&&requestId)await batch.acknowledge(kind,requestId);
    if(mounted.current)setNotice(result.status==="complete"
      ? "已確認："+result.successful+" 完成、"+result.skipped+" 略過。"+(refreshed?"":"資產顯示待重新整理。")
      : "此批次已逾期。");
   }else if(mounted.current)setNotice("批次結果尚未確認；請從原交易查核，不會另外送出一筆。");
  }catch{if(mounted.current)setNotice("目前無法確認結果，請稍後以原交易查核。");}
  finally{sending.current=false;if(mounted.current){setBatchBusy(false);refresh(n=>n+1);}}
 }
 async function sendVisitInvites(){
  if(!inviteAll||!data?.invitationEnabled||sending.current||visiting.current)return;
  if(!window.confirm("確認向符合資格的仙友寄送本日來訪邀請？同一人每日僅一封。"))return;
  sending.current=true;setBatchBusy(true);setNotice("");
  try{
    const result=await inviteAll();
    if(result.status!=="complete"||!Number.isSafeInteger(result.sent)||result.sent<0)throw Error("INVITE_UNCONFIRMED");
    if(mounted.current)setNotice("已確認寄送 "+result.sent+" 封仙緣來訪邀請。");
  }catch{if(mounted.current)setNotice("邀請結果待確認，重新讀取今日紀錄後再試；不會重複寄送。");}
  finally{sending.current=false;if(mounted.current){setBatchBusy(false);refresh(n=>n+1);}}
 }
 function back(){
  if(sending.current)return;
  if(cave){returnTo.current=cave.id;setCave(null);return;}
  attempt.current++;onClose();
 }
 const message=!settled?"正在讀取仙友名冊":!data?"名冊暫時無法讀取，請重新讀取。":
  loadingCave?"正在開啟好友洞府":notice||(!data.friends.length?"目前沒有雙向仙友。":"");
 if(typeof document==="undefined")return null;
 // Keep the visiting cave out of the own-farm cave visibility selector.
 return createPortal(<dialog ref={room} className="farm-friends-released-shell" data-released-cave={cave?true:undefined} aria-label={cave?"好友洞府":"仙緣閣"}
  onCancel={event=>{if(event.currentTarget===event.target){event.preventDefault();back();}}}>
  {cave?<section className="farm-friends-visited-scene" aria-label="好友洞府（唯讀）">
    <FarmSceneInteractionLayer plots={mapServerLands(cave.scene.lands)} state={cave.scene}
      ownerLabel="好友洞府" readOnly startInCave busy={false} onReturnHome={back} caveReturnLabel="返回仙緣閣"/>
   </section>:<FarmFriendsRosterPanel rankTransport={rankTransport} panelRef={list} data={data??emptyReleasedFriends} mode={mobile?"mobile":"desktop"} pageSize={pageSize} releasedLayout
   verifiedStatusById={status?.key===statusKey?status.value:undefined} viewerMetrics={viewerMetrics}
   query={query} page={page} busy={!settled||loadingCave||batchBusy} batchChecks={data?batchChecks:undefined} onBatch={applyBatch} statsVerified={!!data} statusMessage={message}
   onAction={(id,kind)=>{if(kind==="cave")void openCave(id);}} onInvite={inviteAll?()=>void sendVisitInvites():undefined} onClose={back}
   onPage={setPage} onSearch={value=>{setPage(1);setQuery(value);}}
   onRefresh={()=>{setNotice("");refresh(n=>n+1);}}/>}
 </dialog>,document.body);
}
