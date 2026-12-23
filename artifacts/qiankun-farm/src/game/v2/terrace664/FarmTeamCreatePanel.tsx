import { useState } from "react";
import { reviewBadge, reviewTeamName, TEAM_NAME_REVIEW_NOTICE } from "./teamNameReview";

// Original approved selection-page order. This only labels new user selections;
// it does not assign art to an existing team or change the backend badge integer.
const BADGE_GROUPS=[
  ["四象",["青龍","白虎","朱雀","玄武"]], ["祥瑞",["麒麟","鳳凰","白澤","貔貅"]],
  ["天象",["曜日","玄月","星辰","雷霆"]], ["山海",["崇山","滄海","流雲","蒼松"]],
  ["靈植",["金蓮","仙竹","寒梅","靈藤"]], ["道法",["太極","八卦","五行","乾坤"]],
] as const;
const BADGE_OPTIONS=BADGE_GROUPS.flatMap(([group,names],groupIndex)=>names.map((name,index)=>({group,name,id:groupIndex*4+index+1})));
const badgeImage=(badge:number)=>{
  const selected=BADGE_OPTIONS.find(option=>option.id===badge);
  return selected?`${import.meta.env.BASE_URL??"/"}images/farm/tiangong/team-emblems/${selected.group}/${selected.name}.png`:undefined;
};
export type FarmTeamCreatePanelProps = {
  approvedName?:string;
  busy?: boolean;
  message?: string;
  onSubmit?: (input: { name: string; badge: number }) => void;
};

/** 建隊表單。名稱是否可用的最終判定在伺服器端。 */
export function FarmTeamCreatePanel({ approvedName, busy = false, message = "", onSubmit }: FarmTeamCreatePanelProps) {
  const [name, setName] = useState("");
  const [badge, setBadge] = useState(1);
  const review = reviewTeamName(approvedName ?? name);
  const ready = review.ok && reviewBadge(badge) && Boolean(onSubmit) && !busy;
  const hint = review.ok ? "" : TEAM_NAME_REVIEW_NOTICE[review.reason];

  return (
    <div className="terrace664__panel">
      <h3 className="terrace664__title">建立隊伍</h3>
      <label className="terrace664__field">
        <span>隊名</span>
        <input
          type="text"
          value={approvedName ?? name}
          readOnly={approvedName!==undefined}
          onChange={event => setName(event.target.value)}
          autoComplete="off"
          style={{ minHeight: 44 }}
        />
      </label>
      <label className="terrace664__field tiangong-badge-choice">
        <span>隊徽</span>
        {badgeImage(badge)&&<img src={badgeImage(badge)} alt="隊徽預覽" width={96} height={96} draggable={false}/>}
        <select aria-label="徽章" value={badge} onChange={event=>setBadge(Number(event.target.value))} disabled={busy}>
          {BADGE_GROUPS.map(([group,names],groupIndex)=><optgroup key={group} label={group}>
            {names.map((label,index)=><option key={label} value={groupIndex*4+index+1}>{label}</option>)}
          </optgroup>)}
        </select>
      </label>      <div className="terrace664__actions">
        <button
          type="button"
          className="terrace664__primary"
          disabled={!ready}
          onClick={() => { if (review.ok) onSubmit?.({ name: review.name, badge }); }}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          {busy ? "建立中…" : "建立隊伍（88 金幣）"}
        </button>
      </div>
      <p className="terrace664__message" role="status">{message || hint}</p>
    </div>
  );
}
