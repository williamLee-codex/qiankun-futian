import {useState} from "react";

/** Describes the approved rules only; never calculates, enables or awards anything. */
const topics = [
  ["仙友容量", "基本容量為 30 位。僅展示中的赤血參可提高仙友容量。"],
  ["六田加成", "每有 5 位有效仙友，六田的生長與收成加成各增加 1%。"],
  ["專屬農夫", "對方實際啟用專屬農夫時，可以拜訪洞府，但不能借運或協助收成。"],
  ["拜訪洞府", "洞府只能參觀。拜訪已啟用農夫的仙友，符合條件時得 2 分；未啟用不加分。"],
  ["借運與協助收成", "借運自動選第 2～5 田中符合條件、價值最高的一田，須成熟滿 1 小時，可被護田符阻擋。協助收成一次處理第 1～5 田符合條件的成熟作物，不受護田符影響。"],
  ["每日操作", "借運和協助各自計次，上限為仙友數扣除已啟用專屬農夫的仙友。兩項對同一人各有 24 小時冷卻，未成功不扣次數；批次操作開放狀態及資格以正式系統核對結果為準。"],
  ["邀請來訪", "邀請須實際送達站內信才計分；同一仙友當日只計一次。能否發送以目前面板權限為準。"],
  ["仙緣積分", "首次成為雙向仙友，雙方各得 10 分；有效被互動得 10 分，同一仙友每日只計一次。成功借運、協收、邀請各得 1 分；總上限為仙友容量 ×13。"],
  ["仙緣活躍榜", "週榜前 10 名、季榜前 20 名。各名次有獨立門檻，未達門檻該名次懸缺，同分以先達成者優先。"],
  ["七日活躍", "以台灣時間每日 05:00 換日。同日登入只記一次，不計仙緣積分；無法核對的日期不標為已登入。"],
] as const;

export function FarmFriendsRosterRules() {
  const [page,setPage]=useState(0);
  const [title,body]=topics[page];
  return <section className="farm-friends-rules-view" aria-label="仙緣規則">
    <div aria-live="polite" className="farm-friends-rules-copy">
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
    <nav className="farm-friends-rules-pages" aria-label="仙緣規則頁碼">
      <button type="button" disabled={page===0} onClick={()=>setPage(i=>Math.max(0,i-1))}>上一頁</button>
      <output>{page+1}／{topics.length}</output>
      <button type="button" disabled={page===topics.length-1} onClick={()=>setPage(i=>Math.min(topics.length-1,i+1))}>下一頁</button>
    </nav>
  </section>;
}
