import {useEffect,useRef,useState,type FormEvent} from "react";
import type {createFarmV2Api} from "./farmV2ApiClient";
import {FarmOrdinaryTeamInterior} from "./FarmOrdinaryTeamInterior";
import {reviewTeamName} from "./terrace664/teamNameReview";
type Api=ReturnType<typeof createFarmV2Api>;
type Application=Awaited<ReturnType<Api["terraceTeamNameApplication"]["read"]>>;

export function FarmTeamNameApplicationInterior({api,createApi,onCreated}:{
  api:Api["terraceTeamNameApplication"];
  createApi?:Api["terraceTeamCreate"];
  onCreated:()=>void;
}) {
  const [application,setApplication]=useState<Application>();
  const [name,setName]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const active=useRef(false);
  const pending=useRef<{name:string;id:string} | undefined>(undefined);
  const refresh=async()=>{
    if(active.current)return;
    active.current=true;setBusy(true);setMessage("");
    try{setApplication(await api.read());}
    catch{setMessage("無法查詢隊名審核狀態，請重新查詢。");}
    finally{active.current=false;setBusy(false);}
  };
  useEffect(()=>{
    let mounted=true;
    void api.read().then(value=>{if(mounted)setApplication(value);},()=>{
      if(mounted)setMessage("無法查詢隊名審核狀態，請重新查詢。");
    });
    return ()=>{mounted=false;};
  },[api]);
  async function submit(event:FormEvent) {
    event.preventDefault();
    const checked=reviewTeamName(name);
    if(active.current||!checked.ok||!(application?.status==="none"||application?.status==="rejected"))return;
    if(pending.current&&pending.current.name!==checked.name){
      setMessage("前次結果未確認，請以原隊名重試或先查詢。");return;
    }
    active.current=true;setBusy(true);setMessage("");
    try{
      pending.current??={name:checked.name,id:crypto.randomUUID()};
      const result=await api.submit(pending.current.name,pending.current.id);
      if(result.status==="none"||result.name!==pending.current.name)throw new Error("TEAM_NAME_UNCONFIRMED");
      setApplication(result);pending.current=undefined;
    }catch{setMessage("未能確認申請結果，請查詢或以原隊名重試。");}
    finally{active.current=false;setBusy(false);}
  }
  const approved=application?.status==="approved"?application.name:undefined;
  return <section aria-label="隊名申請">
    <h3>隊名申請</h3>
    <p>申請與審核不扣金幣。核准後才能建立隊伍。</p>
    <div role="status">{message||(application?.status==="pending"?"審核中":application?.status==="approved"?"已核准":application?.status==="rejected"?"未通過":application?.status==="none"?"尚未申請":"查詢中")}{application?.name?"："+application.name:""}</div>
    {application?.status==="pending"&&<p>隊名由其他具權限的管理員審核；審核與發佈均完成後才會顯示核准。申請不會扣款。</p>}
    <button type="button" disabled={busy} onClick={()=>void refresh()}>重新查詢審核狀態</button>
    {(application?.status==="none"||application?.status==="rejected")&&
      <form onSubmit={event=>void submit(event)}>
        <label>申請隊名 <input type="text" value={name} onChange={event=>setName(event.target.value)} autoComplete="off" style={{minHeight:44}}/></label>
        <button type="submit" disabled={busy||!reviewTeamName(name).ok} style={{minHeight:44}}>送出隊名申請</button>
      </form>}
    {approved&&createApi&&<FarmOrdinaryTeamInterior key={approved} api={createApi} onCreated={onCreated} approvedName={approved}/>}
  </section>;
}