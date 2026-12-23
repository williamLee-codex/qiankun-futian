import { useEffect, useRef, useState } from "react";
import { AUTO_PURCHASE, type AutoHuntApi, type AutoIntent, type AutoScope, type AutoState } from "./terraceAutoHunt";

export function FarmTerraceAutoHunt({api,scope,onPurchase}:{api:AutoHuntApi;scope:AutoScope;onPurchase?:()=>void}){
 const [state,setState]=useState<AutoState|null>(null);
 const [pending,setPending]=useState<AutoIntent|null>(null);
 const [ready,setReady]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [confirm,setConfirm]=useState(false);
 const lock=useRef(false);
 useEffect(()=>{
  let active=true;
  setState(null);setReady(false);setConfirm(false);setPending(null);
  void api.pending().then(p=>{if(active){setPending(p);setReady(true);}},()=>{if(active)setMessage("暫時無法確認上次交易，請重新進入。");});
  void api.status(scope).then(s=>{if(active)setState(s);},()=>{if(active)setMessage("暫時無法確認自動開荒狀態，請重新進入。");});
  return()=>{active=false;};
 },[api,scope.teamId,scope.week]);
 async function run(intent:AutoIntent){
  if(lock.current||!ready)return;
  lock.current=true;setBusy(true);setPending(intent);setConfirm(false);
  try{
   const result=intent.path===AUTO_PURCHASE?await api.purchase():await api.toggle(intent.body);
   const current=await api.pending();setPending(current);
   if(intent.path===AUTO_PURCHASE&&["purchased","already_owned"].includes(result.status))onPurchase?.();
   setMessage(result.status==="insufficient_funds"?"水晶不足，未完成購買。":result.status==="wallet_not_active"?"錢包尚未啟用。":result.status==="ok"?"設定已確認。":result.status==="purchased"||result.status==="already_owned"?"永久權益已確認。":"未完成設定，請查看最新狀態。");
   setState(null);
   setState(await api.status(scope));
  }catch{
   setMessage("尚未確認交易結果，請使用原交易重新確認；不會自動重送。");
   try{setPending(await api.pending());}catch{/* Retain the offered intent. */}
  }finally{lock.current=false;setBusy(false);}
 }
 return <section aria-label="自動開荒權益" className="terrace664__actions">
  <h4>自動開荒</h4>
  <p>49 水晶永久權益，每帳號僅購買一次。使用每日共用敲擊額度，由伺服器排程執行。</p>
  {state && <p role="status">{state.owned?"已擁有永久權益":"尚未擁有永久權益"}；{state.enabled?"已啟用排程":"未啟用排程"}</p>}
  {message&&<p role="status">{message}</p>}
  {pending ? <button type="button" disabled={busy||!ready} onClick={()=>void run(pending)}>確認上次自動開荒交易</button> :
   ready&&state&&!state.owned&&state.purchaseAvailable ? confirm ? <>
     <button type="button" disabled={busy} onClick={()=>void run({path:AUTO_PURCHASE})}>確認購買（49 水晶）</button>
     <button type="button" disabled={busy} onClick={()=>setConfirm(false)}>取消</button>
   </> : <button type="button" disabled={busy||!ready} onClick={()=>setConfirm(true)}>購買永久權益（49 水晶）</button> : null}
  {!pending&&state&&(state.enabled||state.owned&&state.canEnable)&&<button type="button" disabled={busy||!ready}
   onClick={()=>void run({path:"farm/v2/terrace/team/auto",body:{scope:state.scope,seatedAt:state.seatedAt,expectedRevision:state.revision,enabled:!state.enabled}})}>{state.enabled?"停用自動開荒":"啟用自動開荒"}</button>}
 </section>;
}
