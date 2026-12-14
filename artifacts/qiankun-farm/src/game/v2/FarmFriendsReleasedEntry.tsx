import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {FarmFriendsRosterPanel} from "./FarmFriendsRosterPanel";
import {FarmSceneInteractionLayer} from "./FarmSceneInteractionLayer";
import {mapServerLands} from "./farmV2SceneAdapter";
import {emptyReleasedFriends,readReleasedFriendsData} from "./farmReleasedFriendsData";
import {sliceFriendsPage,type FarmFriendsRosterData} from "./friendsRosterModel";
import {readReleasedRosterStatus,type ReleasedRosterStatus} from "./farmReleasedRosterStatus";
import type {FarmV2PublicCave} from "./publicCave";
import "./farmFriendsReleasedEntry.css";

type Props={load:()=>Promise<unknown>;loadStatus?:(ids:readonly string[])=>Promise<unknown>;visit:(id:string,recordVisit?:boolean)=>Promise<FarmV2PublicCave>;onClose:()=>void};
type Visit={id:string;scene:FarmV2PublicCave};
const preview="(min-width:768px)";
export default function FarmFriendsReleasedEntry({load,loadStatus,visit,onClose}:Props){
 const room=useRef<HTMLDialogElement>(null);
 const list=useRef<HTMLElement>(null);
 const mounted=useRef(false);
 const attempt=useRef(0),visiting=useRef(false),returnTo=useRef<string|null>(null);
 const [mobile,device]=useState(()=>typeof window!=="undefined"&&!matchMedia(preview).matches);
 const [generation,refresh]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState("");
 const [roster,setRoster]=useState<{g:number;data:FarmFriendsRosterData|null}|null>(null);
 const [cave,setCave]=useState<Visit|null>(null);
 const [loadingCave,setLoadingCave]=useState(false), [notice,setNotice]=useState("");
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
  void Promise.resolve().then(load).then(raw=>readReleasedFriendsData(raw)).then(
    result=>{if(live)setRoster({g:generation,data:result});},
    ()=>{if(live)setRoster({g:generation,data:null});},
  );
  return()=>{live=false;};
 },[load,generation]);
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
 function back(){
  if(cave){returnTo.current=cave.id;setCave(null);return;}
  attempt.current++;onClose();
 }
 const message=!settled?"正在讀取仙友名冊":!data?"名冊暫時無法讀取，請重新讀取。":
  loadingCave?"正在開啟好友洞府":notice||(!data.friends.length?"目前沒有雙向仙友。":"可拜訪洞府；借運與協助收成尚未開放。");
 if(typeof document==="undefined")return null;
 // Keep the visiting cave out of the own-farm cave visibility selector.
 return createPortal(<dialog ref={room} className="farm-friends-released-shell" data-released-cave={cave?true:undefined} aria-label={cave?"好友洞府":"仙緣閣"}
  onCancel={event=>{if(event.currentTarget===event.target){event.preventDefault();back();}}}>
  {cave?<section className="farm-friends-visited-scene" aria-label="好友洞府（唯讀）">
    <FarmSceneInteractionLayer plots={mapServerLands(cave.scene.lands)} state={cave.scene}
      ownerLabel="好友洞府" readOnly startInCave busy={false} onReturnHome={back} caveReturnLabel="返回仙緣閣"/>
   </section>:<FarmFriendsRosterPanel panelRef={list} data={data??emptyReleasedFriends} mode={mobile?"mobile":"desktop"}
   verifiedStatusById={status?.key===statusKey?status.value:undefined}
   query={query} page={page} busy={!settled||loadingCave} statsVerified={!!data} statusMessage={message}
   onAction={(id,kind)=>{if(kind==="cave")void openCave(id);}} onClose={back}
   onPage={setPage} onSearch={value=>{setPage(1);setQuery(value);}}
   onRefresh={()=>{setNotice("");refresh(n=>n+1);}}/>}
 </dialog>,document.body);
}
