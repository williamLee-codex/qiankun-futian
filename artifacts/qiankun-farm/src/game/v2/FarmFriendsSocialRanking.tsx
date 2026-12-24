import {useEffect,useState} from "react";
import {displayRankUnits,type RankBoardRead,type RankKind,type RankPanelTransport} from "./farmV2RankReadContract";

/** Reads the same authenticated social board as 天道榜冊. No locally calculated standings. */
export function FarmFriendsSocialRanking({mode,transport}:{mode:"desktop"|"mobile";transport?:RankPanelTransport}){
 const [kind,setKind]=useState<RankKind>("week"),[attempt,retry]=useState(0),[page,setPage]=useState(0);
 const [result,setResult]=useState<{key:string;data:RankBoardRead|null;failed:boolean}|null>(null);
 const key=kind+":"+attempt;
 const current=result?.key===key?result:null;
 useEffect(()=>{
   if(!transport)return;
   let active=true;
   void Promise.resolve().then(()=>transport.board(kind,"social",null)).then(data=>{
     if(active)setResult({key,data,failed:data.kind!==kind||data.board!=="social"});
   },()=>{if(active)setResult({key,data:null,failed:true});});
   return ()=>{active=false;};
 },[transport,kind,key]);
 const board=transport&&current&&!current.failed?current.data:null;
 const size=mode==="desktop"?10:6;
 const pages=Math.max(1,Math.ceil((board?.slots.length??0)/size)), visiblePage=Math.min(page,pages-1);
 const hasRank=board?.slots.some(slot=>!slot.vacant)===true;
 const status=!transport?"仙緣活躍榜資料尚未開放":!current?"正在讀取仙緣活躍榜…":current.failed?"暫時無法讀取仙緣活躍榜，請重讀。":!board?.period?"目前尚無榜期資料。":!hasRank?"目前尚無上榜紀錄。":"";
 return <section className="farm-friends-rules-view farm-friends-social-view" aria-label="仙緣活躍榜">
  <div className="farm-friends-social-heading"><h3>仙緣活躍榜</h3><div className="farm-friends-social-period">
    {(["week","season"] as const).map(value=><button key={value} type="button" aria-pressed={kind===value} onClick={()=>{setKind(value);setPage(0);}}>{value==="week"?"週榜":"季榜"}</button>)}
  </div></div>
  <div className="farm-friends-social-content">
    {status&&<p role="status">{status}{current?.failed&&transport&&<button type="button" onClick={()=>retry(n=>n+1)}>重讀活躍榜</button>}</p>}
    {board?.period&&<><p className="farm-friends-social-cycle">{board.period.key}　{board.period.settled?"已結算":"尚未結算"}　我的積分：{displayRankUnits(board.personal.score,board.scale)}</p>
      <table aria-label="仙緣活躍榜排名"><thead><tr><th scope="col">名次</th><th scope="col">上榜門檻</th><th scope="col">玩家暱稱</th><th scope="col">積分</th></tr></thead>
      <tbody>{board.slots.slice(visiblePage*size,(visiblePage+1)*size).map(slot=><tr key={slot.place}><th scope="row">{slot.place}</th><td>{displayRankUnits(slot.minimum,board.scale)}</td><td>{slot.vacant?"懸缺":slot.mine?"我的名次":"—"}</td><td>{displayRankUnits(slot.score,board.scale)}</td></tr>)}</tbody></table></>}
  </div>
  <nav className="farm-friends-rules-pages" aria-label="仙緣活躍榜頁碼">
    <button type="button" disabled={visiblePage===0} onClick={()=>setPage(visiblePage-1)}>上一頁</button>
    <output>{visiblePage+1}／{pages}</output>
    <button type="button" disabled={visiblePage>=pages-1} onClick={()=>setPage(visiblePage+1)}>下一頁</button>
  </nav>
 </section>;
}
