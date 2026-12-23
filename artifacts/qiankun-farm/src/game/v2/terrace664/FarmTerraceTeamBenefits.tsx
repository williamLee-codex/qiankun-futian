import {useEffect,useRef,useState,useCallback} from 'react';
import {BENEFIT_DEED,BENEFIT_MATCH,BENEFIT_OPT,type BenefitIntent,type DeedStatus,type RandomStatus,type TeamBenefitApi} from './terraceTeamBenefits';
const failure:Record<string,string>={weekly_closed:'本週梯田已關閉',no_candidate:'暫無符合資格的隊伍',friend_capacity_full:'好友名額不足',friend_not_eligible:'無法建立好友',stale_scope:'隊伍狀態已變動',captain_required:'僅現任隊長可設定',revision_conflict:'設定已變動，請確認最新狀態',intent_conflict:'交易識別碼衝突',not_eligible:'未符合名契資格',assignment_conflict:'本週已有不同名契掛載',already_owns_another_name:'已持有其他名契',name_already_owned:'隊名已由其他玩家持有',finalized_evidence_required:'尚未累積三次有效前三名',insufficient_funds:'水晶餘額不足',wallet_not_active:'錢包目前不可使用'};
export function FarmTerraceTeamBenefits({api,randomEnabled,deedEnabled,onCommitted}:{api:TeamBenefitApi;randomEnabled:boolean;deedEnabled:boolean;onCommitted?:()=>void}){
 const [random,setRandom]=useState<RandomStatus|null>(null),[deed,setDeed]=useState<DeedStatus|null>(null),[pending,setPending]=useState<BenefitIntent|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[randomError,setRandomError]=useState(false),[deedError,setDeedError]=useState(false);const lock=useRef(false);
 const reload=useCallback(async()=>{
  setRandomError(false);setDeedError(false);
  const reads:Promise<unknown>[]=[];
  if(randomEnabled)reads.push(api.readRandom().then(setRandom,()=>{setRandom(null);setRandomError(true);}));
  if(deedEnabled)reads.push(api.readDeed().then(setDeed,()=>{setDeed(null);setDeedError(true);}));
  await Promise.all(reads);
 },[api,randomEnabled,deedEnabled]);
 useEffect(()=>{let live=true;setReady(false);setPending(null);void api.pending().then(p=>{if(live){setPending(p);setReady(true);}},()=>{if(live)setMessage('無法確認上次交易，請重新進入。');});void reload();return()=>{live=false;};},[api,reload]);
 const run=async(intent:BenefitIntent)=>{
  if(lock.current||!ready||(intent.path===BENEFIT_DEED?!deedEnabled:!randomEnabled))return;
  lock.current=true;setBusy(true);setMessage('');
  try{
   const r=await api.commit(intent);setPending(null);
   if(r.status==='joined'){setMessage(`已成功配隊・席位 ${r.seat}・隊伍 ${r.teamId}`);onCommitted?.();}
   else if(r.status==='ok')setMessage(r.enabled?'已開放隨機配隊':'已停止接受配隊');
   else if(r.status==='purchased'||r.status==='already_owned'){setMessage(r.status==='purchased'?'購買成功，仙緣名契已掛載本週隊伍':'已持有仙緣名契，本週掛載成功');onCommitted?.();}
   else setMessage(failure[r.status]??'交易未完成');
   await reload();
  }catch{setMessage('交易結果尚未確認，只能重送原交易。');try{setPending(await api.pending());}catch{setReady(false);}}
  finally{lock.current=false;setBusy(false);}
 };
 const block=busy||!ready||pending!==null;
 return <section aria-label="仙緣隊伍權益">
  {pending&&<div role="status"><p>上次交易尚未確認。不得重複扣款或重新配隊。</p><button type="button" disabled={busy||!ready||(pending.path===BENEFIT_DEED?!deedEnabled:!randomEnabled)} onClick={()=>void run(pending)}>恢復原交易</button></div>}
  {randomEnabled&&<section aria-label="隨機配隊"><h4>隨機配隊</h4>{randomError?<p role="status">無法讀取權威配隊狀態。</p>:random?.status==='weekly_closed'?<p>本週梯田已關閉</p>:random?.status==='ok'?<><button type="button" disabled={block} onClick={()=>void run({path:BENEFIT_MATCH,body:{week:random.week}})}>隨機配隊</button>{random.captains.map(c=><p key={c.teamId}>隊伍 {c.teamId.slice(0,8)}・{c.enabled?'接受配隊':'不接受配隊'} <button type="button" disabled={block} onClick={()=>void run({path:BENEFIT_OPT,body:{week:random.week,teamId:c.teamId,seatedAt:c.seatedAt,enabled:!c.enabled,expectedRevision:c.revision}})}>{c.enabled?'停止接受配隊':'開放接受配隊'}</button></p>)}</>:<p>正在讀取配隊資格…</p>}</section>}
  {deedEnabled&&<section aria-label="仙緣名契"><h4>仙緣名契</h4>{deedError?<p role="status">無法讀取權威名契資格。</p>:deed?.status==='ok'?<><p>隊名：{deed.displayName}</p><p>{deed.owned?'已永久持有':`有效前三名：${deed.eligibility.qualifyingWeeks}／3`}</p>{deed.assigned?<p>本週已掛載仙緣名契</p>:<button type="button" disabled={block||(!deed.eligibility.qualifies&&deed.eligibility.status!=='already_owned')} onClick={()=>void run({path:BENEFIT_DEED,body:{week:deed.week,teamId:deed.teamId,seatedAt:deed.seatedAt}})}>{deed.eligibility.status==='already_owned'?'掛載已持有名契':'購買永久名契（99 水晶）'}</button>}</>:deed?.status==='not_eligible'?<p>僅符合資格的現任隊長可以購買。</p>:deed?.status==='team_selection_required'?<p>目前需先確認隊伍選擇。</p>:deed?.status==='weekly_closed'?<p>本週梯田已關閉</p>:<p>正在讀取名契資格…</p>}</section>}
  {message&&<p role="status" aria-live="polite">{message}</p>}
 </section>;
}
