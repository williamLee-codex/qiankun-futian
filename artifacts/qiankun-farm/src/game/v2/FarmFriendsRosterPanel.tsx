import {releasedFriendBatchThreshold,type ReleasedFriendBatchKind} from "./farmReleasedFriendBatchTransport";
import {attachReleasedStatus,type ReleasedRosterStatus} from "./farmReleasedRosterStatus";
import {useState,type Ref} from "react";
import {friendActions, mutualVisitSummary, sliceFriendsPage, type FarmFriendsRosterRow, type FarmFriendsRosterData} from "./friendsRosterModel";
import type { FriendsRosterViewerMetrics } from "./friendsRosterViewerMetrics";
import {FarmFriendsSocialRanking} from "./FarmFriendsSocialRanking";
import type {RankPanelTransport} from "./farmV2RankReadContract";
import {FarmFriendsRosterRules} from "./FarmFriendsRosterRules";
import "./farmFriendsRosterPanel.css";
import rosterDesktop from "./roster-art/desktop.webp";
import rosterMobile from "./roster-art/mobile.webp";

type Mode = "desktop" | "mobile";
type Destination = "cave" | "BORROW" | "ASSIST";
type Metric = number | null;
export type {FarmFriendsRosterRow,FarmFriendsRosterData} from "./friendsRosterModel";
export interface RosterProps {
  data: FarmFriendsRosterData;
  mode: Mode;
  panelRef?: Ref<HTMLElement>;
  verifiedStatusById?: ReleasedRosterStatus;
  page: number;
  pageSize?: number;
  releasedLayout?: boolean;
  query: string;
  busy?: boolean;
  statsVerified?: boolean;
  viewerMetrics?: FriendsRosterViewerMetrics;
  caveEnabled?: boolean;
  statusMessage?: string;
  farmerIconPath?: string;
  fieldIconPaths?: readonly string[];
  onAction: (id:string, destination:Destination) => void;
  onRefresh:()=>void;
  onPage:(page:number)=>void;
  onSearch:(query:string)=>void;
  onClose:()=>void;
  onInvite?:()=>void;
  /** Only wire this to the same released 仙緣活躍榜 used by 天道榜冊. */
  rankTransport?:RankPanelTransport;
  batchChecks?:Partial<Record<ReleasedFriendBatchKind,{ready:boolean;saved:boolean}>>;
  onBatch?:(kind:ReleasedFriendBatchKind)=>void;
}

const safeLocalImage=(path:string|null|undefined) =>
  path && /^\/(?!\/)[a-z0-9/_-]+(?:\.[a-z0-9]+)?$/i.test(path) ? path : null;
const directions=[["拜訪洞府","cave","cave"],["借運","BORROW","borrow"],["協助收成","ASSIST","assist"]] as const;
const headings=["仙友暱稱","關係","農夫","農田開通","7日活躍","拜訪洞府","借運","協助收成"] as const;
const statLabels=["仙友人數","專屬農夫","今日仙緣積分","生長加成","收成加成","今日邀請來訪","今日拜訪洞府","今日借運","今日協助收成"] as const;
const number=(value:Metric)=>Number.isSafeInteger(value) && value!>=0 ? String(value) : "—";
const fraction=(used:Metric,max:Metric)=>number(used)+"／"+number(max);
const percent=(value:Metric|undefined)=>typeof value==="number"&&Number.isFinite(value)&&value>=0 ? value+"%" : "—";
const dayState=(value:boolean|null|undefined)=>value===true?"有登入":value===false?"未登入":"無可核對的登入資料";
const slots=(n:number)=>Array.from({length:n},(_,i)=>i);

/** Browsable presentation only. Its caller supplies an authorized snapshot, never live-mocks counters. */
export function FarmFriendsRosterPanel(props:RosterProps) {
  const {data,mode,busy=false}=props;
  // Rendering status cannot reorder this page or cause more network attempts.
  const originalPage=sliceFriendsPage(data.friends,{mode,page:props.page,query:props.query,pageSize:props.pageSize});
  const page=props.verifiedStatusById?{...originalPage,rows:originalPage.rows.map(row=>attachReleasedStatus(row,props.verifiedStatusById))}:originalPage;
  const summary=mutualVisitSummary(props.verifiedStatusById?data.friends.map(row=>attachReleasedStatus(row,props.verifiedStatusById)):data.friends);
  const [tab,setTab]=useState<"roster"|"rank"|"rules">("roster");
  const [focusedDay,setFocusedDay]=useState<{id:string;date:string}|null>(null);
  const dayIndex=focusedDay ? data.farmDates.indexOf(focusedDay.date) : -1;
  const focusedRow=dayIndex>=0 ? data.friends.find(row=>row.id===focusedDay?.id) : undefined;
  const focusMessage=focusedRow && focusedDay
    ? focusedRow.displayName+" "+focusedDay.date+"："+dayState(focusedRow.active[dayIndex]) : "";
  const message=props.releasedLayout?(props.statusMessage||focusMessage):(props.statusMessage??focusMessage);
  const stats=[
    fraction(summary.friendCount,props.viewerMetrics ? props.viewerMetrics.capacity : data.capacity),number(summary.activeFarmers),fraction(data.points,data.pointLimit),
    percent(props.viewerMetrics?.growth),percent(props.viewerMetrics?.harvest),fraction(data.invited,summary.friendCount),
    fraction(data.visited,summary.friendCount),fraction(data.borrowed,data.operationDailyLimit??(props.verifiedStatusById?summary.actionLimit:null)),fraction(data.assisted,data.operationDailyLimit??(props.verifiedStatusById?summary.actionLimit:null)),
  ];
  const showStat=(value:string)=>props.statsVerified===false?(props.releasedLayout?"尚未取得":"—"):props.releasedLayout&&value.startsWith("—")?"未提供":props.releasedLayout?value.replace("／—","／未提供"):value;
  const avatar=(row:FarmFriendsRosterRow)=> {
    const src=safeLocalImage(row.avatarPath);
    return <span className="farm-friend-identity"><span className="farm-friend-avatar" aria-hidden="true">{src && <img loading="lazy" src={src} alt="" />}</span><span className="farm-friend-nickname" title={row.displayName}>{row.displayName}</span></span>;
  };
  const relationship=(row:FarmFriendsRosterRow)=>{
    const label=row.relationship?.trim();
    return <span className="farm-friend-relationship" title={label||"關係未提供"}>{label||"—"}</span>;
  };
  const farmer=(row:FarmFriendsRosterRow)=>{
    const src=safeLocalImage(props.farmerIconPath);
    const active=row.farmerActive;
    const label=active===true?"專屬農夫已啟用":active===false?"專屬農夫未啟用":"專屬農夫狀態未核對";
    return <span className="farm-friend-farmer-status" data-farmer-state={active===true?"on":active===false?"off":"unknown"} title={label} aria-label={label}>
      {active===true&&src ? <img className="farm-friend-farmer-icon" src={src} alt=""/> : <span aria-hidden="true">{active===true?"啟用":active===false?"未啟":"—"}</span>}
    </span>;
  };
  const land=(row:FarmFriendsRosterRow)=><span className="farm-friend-lands" aria-label="六田開通">
    {slots(6).map(i=>{
      const opened=row.lands[i];
      const src=safeLocalImage(props.fieldIconPaths?.[i]);
      const label="第 "+(i+1)+" 田："+(opened===true?"已開通":opened===false?"未開通":"狀態未核對");
      return <span className={"farm-friend-land"+(src?"":" farm-friend-land-text")} data-land-state={opened===true?"open":opened===false?"closed":"unknown"} key={i} title={label} aria-label={label}>
        {src?<img src={src} alt=""/>:<span aria-hidden="true">{typeof opened==="boolean"?i+1:"?"}</span>}
      </span>;
    })}
  </span>;
  const activity=(row:FarmFriendsRosterRow)=><span className="farm-friend-days" aria-label="最近七日活躍">{slots(7).map(i=>{
    const day=data.farmDates[i];const state=row.active[i];
    const label=(day??"日期未核對")+"："+dayState(state);
    return <button className="farm-friend-day" type="button" data-day={state===true?"on":state===false?"off":"unknown"} key={i}
      title={label} aria-label={label} onClick={()=>{if(day)setFocusedDay({id:row.id,date:day});}}/>;
  })}</span>;
  const action=(row:FarmFriendsRosterRow,index:number)=>{
    const [label,kind,key]=directions[index];
    const item=friendActions(row.farmerActive)[key];
    const recovering=kind==="BORROW"?row.canRecoverBorrow:kind==="ASSIST"?row.canRecoverAssist:false;
    const allowed=kind==="cave"?props.caveEnabled!==false:item.enabled &&
      (recovering===true || (kind==="BORROW"?row.canBorrow:row.canAssist));
    return <span className="farm-friend-action">
      <button type="button" data-friend-action={kind} data-friend-row-id={row.id} data-friend-cave-id={kind==="cave"?row.id:undefined} onClick={()=>props.onAction(row.id,kind)} disabled={!allowed||busy}
        title={!allowed?(kind==="cave"?"尚未連接洞府唯讀服務":row.farmerActive===true?"對方已啟用專屬農夫":row.farmerActive===null?"尚無法核對農夫狀態":"目前僅開放唯讀拜訪"):undefined}
        aria-label={label+"："+row.displayName}>{recovering?"查核":label}</button>
      <span aria-hidden="true"/>
    </span>;
  };
  return <section ref={props.panelRef} className={"farm-friends-roster is-"+mode} aria-label="仙緣閣">
    <img className="farm-friends-background" src={mode==="mobile"?rosterMobile:rosterDesktop} alt={mode==="mobile"?"仙緣閣手機底圖":"仙緣閣桌機底圖"}/>
    <h2 className="sr-only">仙緣閣</h2>
    <button type="button" className="farm-friends-close farm-friends-hit" aria-label="關閉仙緣閣" onClick={props.onClose}/>
    <nav className="farm-friends-switches" aria-label="仙緣閣分頁">
      <button className="farm-friends-hit" type="button" aria-current={tab==="roster"?"page":undefined} aria-label="仙友名冊" onClick={()=>setTab("roster")}/>
      <button className="farm-friends-hit" type="button" aria-current={tab==="rank"?"page":undefined} aria-label="仙緣活躍榜" onClick={()=>setTab("rank")}/>
      <button className="farm-friends-hit" type="button" aria-current={tab==="rules"?"page":undefined} aria-label="仙緣規則" onClick={()=>setTab("rules")}/>
    </nav>
    {tab==="rules"?<FarmFriendsRosterRules mode={mode}/>:tab==="rank"?<FarmFriendsSocialRanking mode={mode} transport={props.rankTransport}/>:<>
    <dl className="farm-friends-stats">{statLabels.map((label,i)=><div key={label}><dt className={props.releasedLayout?undefined:"sr-only"}>{label}</dt><dd>{showStat(stats[i])}</dd></div>)}</dl>
    <label className="farm-friend-search"><span className="sr-only">搜尋仙友</span><input value={props.query} placeholder="搜尋仙友" type="search" onChange={e=>props.onSearch(e.currentTarget.value)}/></label>
    <button className="farm-friends-invite farm-friends-hit" type="button" disabled={busy||!data.invitationEnabled||!props.onInvite} aria-label="一鍵邀請來訪" onClick={props.onInvite}/>
    <button className="farm-friends-refresh farm-friends-hit" type="button" disabled={busy} aria-label="重新讀取" onClick={props.onRefresh}/>
    {props.onBatch&&(props.releasedLayout||(["ASSIST","BORROW"] as const).some(kind=>props.batchChecks?.[kind]?.ready===true))&&
      <div className="farm-friends-batch" aria-label="好友批次操作">
        {(["ASSIST","BORROW"] as const).map(kind=>{
          const gate=props.batchChecks?.[kind];
          const min=releasedFriendBatchThreshold[kind];
          const allowed=props.statsVerified!==false&&data.friends.length>=min;
          const label=kind==="ASSIST"?"一鍵協助收成":"一鍵借運";
          return <button key={kind} type="button" data-friend-batch={kind}
            disabled={busy||gate?.ready!==true||(!allowed&&!gate.saved)}
            onClick={()=>props.onBatch?.(kind)}>
            {props.releasedLayout?<><strong>{label}</strong><span>{min} 位好友 · {gate?.ready!==true?"尚未確認":gate.saved?"查核原交易":allowed?"已達門檻":"未達門檻"}</span></>:<>{label}{gate?.ready!==true?" · 尚未確認":gate.saved?" · 查核":allowed?"":(" · "+min+" 位解鎖")}</>}
          </button>;
        })}
      </div>}
    {mode==="desktop" ? <table className="farm-friends-table farm-friends-rows" aria-label="仙友名冊">
      <thead className={props.releasedLayout?undefined:"sr-only"}><tr>{headings.map((name)=><th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{slots(page.slots).map(i=>{
        const row=page.rows[i];
        return row ? <tr data-roster-slot key={row.id}><th scope="row">{avatar(row)}</th><td>{relationship(row)}</td><td>{farmer(row)}</td><td>{land(row)}</td><td>{activity(row)}</td>{directions.map(([_,kind],k)=><td key={kind}>{action(row,k)}</td>)}</tr>
        : <tr data-roster-slot aria-hidden="true" key={"blank"+i}><td colSpan={headings.length}/></tr>;
      })}</tbody>
    </table> : <ol className="farm-friends-mobile farm-friends-rows" aria-label="仙友名冊">{slots(page.slots).map(i=>{
      const row=page.rows[i];
      return row ? <li data-roster-slot key={row.id}><div className="farm-friend-card-top">{avatar(row)}{relationship(row)}{farmer(row)}{land(row)}{activity(row)}</div><div className="farm-friend-card-actions">{directions.map(([_,kind],k)=><span key={kind}>{action(row,k)}</span>)}</div></li>
      : <li data-roster-slot aria-hidden="true" key={"blank"+i}/>;
    })}</ol>}
    <div className="farm-friends-page" aria-label="仙友名冊頁碼">
      <button className="farm-friends-hit" type="button" aria-label="上一頁" disabled={page.page<=1} onClick={()=>props.onPage(page.page-1)}/>
      <output aria-live="polite" aria-label="目前與總頁數"><span>{page.page}</span><span className="sr-only">／</span><span>{page.totalPages}</span></output>
      <button className="farm-friends-hit" type="button" aria-label="下一頁" disabled={page.page>=page.totalPages} onClick={()=>props.onPage(page.page+1)}/>
      <span className="sr-only">有效仙友 {props.statsVerified===false?"未核對":summary.friendCount+" 位"}</span>
    </div>
    <span className={"farm-friend-day-result"+(message||props.releasedLayout?"":" sr-only")} role="status" title={props.releasedLayout&&message?message:undefined}>{message}</span>
    </>}
  </section>;
}
