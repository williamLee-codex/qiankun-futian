
import {useEffect,useRef,useState} from "react";
import {FarmTeamCreatePanel} from "./terrace664/FarmTeamCreatePanel";
import type {createFarmV2Api} from "./farmV2ApiClient";

export function FarmOrdinaryTeamInterior({api,onCreated,approvedName}: {
  api: ReturnType<typeof createFarmV2Api>["terraceTeamCreate"]; onCreated: () => void; approvedName?:string;
}) {
  const [ready,setReady]=useState(false);
  const [pending,setPending]=useState<{name:string;badge:number}|null>(null);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [message,setMessage]=useState("");
  const active=useRef(false);
  useEffect(()=>{
    let open=true;
    void api.pending().then(x=>{if(open){setPending(x);setReady(true);}},()=>{
      if(open)setMessage("無法安全保存建隊請求，尚未送出。");
    });
    return ()=>{open=false;};
  },[api]);
  async function submit({name,badge}:{name:string;badge:number}) {
    if(!ready||done||active.current||(approvedName!==undefined&&name!==approvedName))return;
    active.current=true;setBusy(true);setMessage("");setPending({name,badge});
    try {
      const result=await api.create(name,badge);
      setMessage(result.message);
      if (result.ok || result.status === "already_created") {setPending(null);setDone(true);onCreated();}
      else setPending(await api.pending());
    } catch {setMessage("未能確認建隊結果，請以同一筆重試。");}
    finally {active.current=false;setBusy(false);}
  }
  return <div>
    {pending ? <div>
      <p>待確認隊伍：{pending.name}（徽章 {pending.badge}）</p>
      <button type="button" disabled={!ready||busy||(approvedName!==undefined&&pending.name!==approvedName)} onClick={()=>void submit(pending)}>重試同一筆建隊</button>
      <p role="status">{message}</p>
    </div> : <FarmTeamCreatePanel approvedName={approvedName} busy={busy} message={message}
      onSubmit={ready&&!done?input=>void submit(input):undefined}/>}
  </div>;
}
