import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./farmTerrace664.css";
import {
  BOARD_THRESHOLDS,
  FULL_TEAM_DAILY_TAPS,
  MATERIAL_LABELS,
  RANK_BANDS,
  SEAT_ROLE_LABELS,
  TALISMANS,
  TAP_QUOTA,
  TERRACE_LAYERS,
  WEEKLY_TAPS,
  dailyTapsForSeat,
  seatAssistBonus,
  seatRole,
  talismanAllowed,
  eventArtName,
  eventArtPath,
  TERRACE_ART,
  TERRACE_DAILY_ART,
  type TalismanCode,
} from "./terrace664Spec";
import { layerColumns, mobileTranspose, strikeable } from "./terrace664Grid";
import { sealedLayer, terrainDrift } from "./terrace664Terrain";
import type {
  TerraceBoardsSnapshot,
  TerraceQuests,
  TerraceSnapshot,
  TerraceTransport,
} from "./terrace664Transport";
import { parseBoards, parseDamageOutcome, parseGonggongOutcome, parseQuests, parseStrikeOutcome, parseTerraceSnapshot } from "./terrace664Transport";

export type FarmTerrace664Props = {
  transport: TerraceTransport;
  /** 桌機母圖；手機沿用同一批格位轉置。 */
  assetBase: string;
  /** Isolated preview badge; production never sets this. */
  preview?: boolean;
  writesEnabled?: boolean;
  layoutOnly?: boolean;
  eventsEnabled?: boolean;
  teamCreate?: {
    pending(): {name:string;badge:number}|undefined;
    create(name:string,badge:number):Promise<{status:"created";charged:88;teamId:string;week:string}>;
  };
};

type Tab = "map" | "boards" | "quests";

const STATUS_TEXT: Record<string, string> = {
  daily_limit: "今日敲擊已用完",
  weekly_closed: "本週梯田未開放",
  wrong_layer: "這一層已經結束",
  slot_not_strikeable: "這一格還沒連通",
  rock_required: "破岩符只能用在岩石格",
  no_obstacles: "這一層沒有可破的格",
  closed: "共工神石尚未開啟",
  unconfirmed: "暫時無法確認結果，請重試。",
};

export function FarmTerrace664({ transport, assetBase, preview = false, writesEnabled = false, layoutOnly = false, eventsEnabled = false, teamCreate }: FarmTerrace664Props) {
  const [snapshot, setSnapshot] = useState<TerraceSnapshot | null>(null);
  const [boards, setBoards] = useState<TerraceBoardsSnapshot | null>(null);
  const [quests, setQuests] = useState<TerraceQuests | null>(null);
  const [tab, setTab] = useState<Tab>("map");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState<"T04" | null>(null);
  // Transpose the same slots below the responsive breakpoint, including when rotated or resized.
  const [mobile, setMobile] = useState(() => globalThis.matchMedia?.("(max-width: 767px)").matches === true);
  useEffect(() => {
    const query = globalThis.matchMedia?.("(max-width: 767px)");
    if (!query) return;
    const sync = () => setMobile(query.matches);
    sync();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", sync);
      return () => query.removeEventListener("change", sync);
    }
    query.addListener?.(sync);
    return () => query.removeListener?.(sync);
  }, []);
  const [viewLayer, setViewLayer] = useState(1);
  const [terrain, setTerrain] = useState<"checking" | "verified" | "drift" | "unavailable">("checking");
  const [drift, setDrift] = useState<readonly string[]>([]);
  const locked = useRef(false);
  /** A deployment without the fixed-grid route must not be probed on every read. */
  const fixedGridOff = useRef(false);

  const read = useCallback(async () => {
    let next: TerraceSnapshot | null = null;
    try {
      next = parseTerraceSnapshot(await transport.read());
      setSnapshot(next);
    } catch {
      setSnapshot(null);
      setMessage("暫時無法讀取梯田，請重試。");
    }
    if (!next) {
      setTerrain("unavailable");
      setDrift([]);
      return;
    }
    if (!transport.fixedGrid || fixedGridOff.current) {
      if (preview) { setTerrain("unavailable"); setDrift([]); return; }
      const mismatch=next.layer===13 && next.buzhouOpen ? [] : next.layer>0 && next.layer<=12
        ? terrainDrift(next.layer,next.slots) : ["地形層級不符"];
      setTerrain(mismatch.length ? "drift" : "verified");
      setDrift(mismatch);
      return;
    }
    try {
      const fixed = parseTerraceSnapshot(await transport.fixedGrid());
      const mismatch = fixed.layer === next.layer ? terrainDrift(fixed.layer, fixed.slots) : [`固定地形層級 ${fixed.layer} ≠ 目前層 ${next.layer}`];
      setDrift(mismatch);
      setTerrain(mismatch.length ? "drift" : "verified");
    } catch {
      fixedGridOff.current = true;
      setTerrain("unavailable");
      setDrift([]);
    }
  }, [transport, preview]);

  useEffect(() => {
    if (!layoutOnly) void read();
  }, [read, layoutOnly]);

  useEffect(() => {
    if (snapshot) setViewLayer(snapshot.layer);
  }, [snapshot?.layer]);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch {
      setMessage("暫時無法確認結果，請重試。");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, []);

  const layers = useMemo(() => TERRACE_LAYERS, []);
  const live = snapshot !== null && viewLayer === snapshot.layer;
  const geometry = useMemo(() => {
    if (!snapshot) return layoutOnly ? sealedLayer(viewLayer) : null;
    if (viewLayer !== snapshot.layer) return sealedLayer(viewLayer);
    const spec = layers.find((entry) => entry.layer === snapshot.layer);
    if (!spec) return null;
    return {
      layer: snapshot.layer,
      cols: layerColumns(spec.slots),
      rows: Math.ceil(spec.slots / layerColumns(spec.slots)),
      slots: snapshot.slots,
    };
  }, [snapshot, layers, viewLayer, layoutOnly]);

  const order = geometry && mobile ? mobileTranspose(geometry).order : geometry?.slots.map((cell) => cell.slot) ?? [];
  const columns = geometry ? (mobile ? mobileTranspose(geometry).cols : geometry.cols) : 1;

  const readOnly = layoutOnly || (!writesEnabled && !preview) || terrain === "drift" || (!preview && terrain !== "verified");
  const scope=snapshot?.teamId ? {teamId:snapshot.teamId,week:snapshot.week,layer:snapshot.layer} : undefined;

  const strike = (slot: number) => run(async () => {
    if (readOnly || !live || !snapshot) return;
    if (armed === "T04") {
      const cell = snapshot.slots.find((entry) => entry.slot === slot);
      const outcome = parseDamageOutcome(await transport.useDamage({ requestId: crypto.randomUUID(), scope, id: "T04", slot: cell ? cell.slot : null }));
      setMessage(STATUS_TEXT[outcome.status] ?? "已使用破岩符");
      if(outcome.status!=="unconfirmed") setArmed(null);
      if(outcome.status!=="unconfirmed") await read();
      return;
    }
    const outcome = parseStrikeOutcome(await transport.strike({ requestId: crypto.randomUUID(), scope, slot, auto: false }));
    setMessage(outcome.status === "ok" ? `破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "無法敲擊");
    if (outcome.event) setMessage((previous) => `${previous}／${outcome.event!.label}`);
    await read();
  });

  const auto = () => run(async () => {
    if (readOnly || !live) return;
    const outcome = parseStrikeOutcome(await transport.strike({ requestId: crypto.randomUUID(), scope, slot: null, auto: true }));
    setMessage(outcome.status === "ok" ? `自動開荒：破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "無法自動開荒");
    await read();
  });

  const gonggong = () => run(async () => {
    if (readOnly || !snapshot?.buzhouOpen) return;
    const outcome = parseGonggongOutcome(await transport.gonggong({ requestId: crypto.randomUUID(), scope }));
    setMessage(outcome.status === "ok" ? `共工神石：破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "共工神石未開啟");
    await read();
  });

  const activate = (id: TalismanCode) => run(async () => {
    if (readOnly || !live) return;
    const answer = (await transport.activate({ requestId: crypto.randomUUID(), scope, id })) as { status?: string };
    setMessage(answer?.status === "ok" ? `已啟用${TALISMANS.find((entry) => entry.code === id)?.name ?? id}` : "目前無法啟用這張靈符");
    await read();
  });

  const quake = () => run(async () => {
    if (readOnly || !live) return;
    const outcome = parseDamageOutcome(await transport.useDamage({ requestId: crypto.randomUUID(), scope, id: "T06", slot: null }));
    setMessage(outcome.status === "ok" ? `震山符：命中 ${outcome.targets.length} 格，共破障 ${outcome.targets.reduce((sum, target) => sum + target.damage, 0)}` : STATUS_TEXT[outcome.status] ?? "沒有可破的格");
    await read();
  });

  const openEvent = (ambient: string) => run(async () => {
    if (!eventsEnabled || !live || !scope || scope.layer > 12 || terrain !== "verified" || !transport.interact) return;
    const payload=await transport.interact({requestId:crypto.randomUUID(),scope,ambient});
    if(!payload || typeof payload!=="object") throw Error("EVENT_UNCONFIRMED");
    const result=payload as {status?:string;event?:{tier?:number;sprite_code?:string;label?:string}};
    if(result.status==="none") setMessage("本次未觸發天道事件。");
    else if(result.status==="ok" && result.event?.label && typeof result.event.tier==="number" &&
       eventArtName(result.event.tier,"",result.event.sprite_code)===result.event.label){
      setMessage(result.event.label+(result.event.sprite_code==="descent-06"?"：獲得造化果 ×5。":"：已結算。"));
    } else throw Error("EVENT_UNCONFIRMED");
    await read();
  });
  const openBoards = () => run(async () => {
    setTab("boards");
    setBoards(parseBoards(await transport.boards()));
  });

  const openQuests = () => run(async () => {
    setTab("quests");
    setQuests(parseQuests(await transport.quests()));
  });

  const barrier = snapshot ? snapshot.slots.reduce((sum, cell) => sum + Math.max(0, cell.barrier), 0) : 0;

  const [teamName,setTeamName]=useState("");
  const [teamBadge,setTeamBadge]=useState(1);
  const [confirmTeam,setConfirmTeam]=useState(false);
  const [teamBusy,setTeamBusy]=useState(false);
  const [teamCreated,setTeamCreated]=useState(false);
  const [teamFeedback,setTeamFeedback]=useState("");
  const teamLock=useRef(false);
  const pendingTeam=teamCreate?.pending();
  const draftTeam=pendingTeam??{name:teamName.trim(),badge:teamBadge};
  async function createTeam() {
    if (!teamCreate||teamLock.current||!draftTeam.name||teamCreated) return;
    teamLock.current=true;
    setTeamBusy(true);setTeamFeedback("");
    try {
      await teamCreate.create(draftTeam.name,draftTeam.badge);
      setTeamCreated(true);setConfirmTeam(false);
      setTeamFeedback("已建立隊伍，扣除 88 金幣。");
      void read();
    } catch {
      setTeamFeedback("尚未確認建隊結果。若有待確認紀錄，請重試同一筆。");
    } finally {teamLock.current=false;setTeamBusy(false);}
  }
  return <section className="terrace664" aria-label="天工仙境 664 格">
    <header className="terrace664__head">
      <h3>天工仙境・仙緣梯田</h3>
      <p role="status" className="terrace664__state">
        {layoutOnly ? "12 層・664 格固定地形。僅供瀏覽，開荒尚未開放。" : snapshot ? (snapshot.buzhouOpen ? "共工神石・已破 12 層" : `${snapshot.layer} / 12 層・本層靈障 ${barrier}・已破 ${snapshot.clearedLayers} 層`) : "讀取中"}
        {preview && <span className="terrace664__preview">隔離預覽</span>}
      </p>
      {snapshot && !preview && !writesEnabled && <p className="terrace664__hint">目前僅可查看地形，尚未開放敲擊。</p>}
    </header>

    <div className="terrace664__tabs" role="tablist" aria-label="天工仙境分頁">
      <button type="button" role="tab" aria-selected={tab === "map"} onClick={() => setTab("map")}>地圖</button>
      {!layoutOnly && <button type="button" role="tab" aria-selected={tab === "boards"} onClick={openBoards}>三榜</button>}
      {!layoutOnly && <button type="button" role="tab" aria-selected={tab === "quests"} onClick={openQuests}>尋寶與勳章</button>}
    </div>

    {tab === "map" && <>
      <ol className="terrace664__layers" aria-label="十二層進度">
        {layers.map((layer) => {
          const summary = snapshot?.layers.find((entry) => entry.layer === layer.layer);
          const state = snapshot && layer.layer < snapshot.layer ? "done" : snapshot && layer.layer === snapshot.layer ? "current" : "todo";
          return <li key={layer.layer} data-state={state}>
            <button type="button" aria-pressed={viewLayer === layer.layer} className="terrace664__layer-button"
              onClick={() => setViewLayer(layer.layer)} title={summary ? `剩餘靈障 ${summary.remaining}` : undefined}>
              {layer.layer}
            </button>
          </li>;
        })}
      </ol>
      {terrain !== "checking" && <p className="terrace664__terrain" data-terrain={terrain} role="status">
        {terrain === "verified" && "權威地形已核對（固定 664 格）"}
        {terrain === "unavailable" && "權威地形核對暫不可用"}
        {terrain === "drift" && `地形與核定版本不一致：${drift.slice(0, 3).join("；")}`}
      </p>}

      {!layoutOnly && viewLayer !== snapshot?.layer && <p className="terrace664__layer-note">
        第 {viewLayer} 層・{(() => {
          const summary = snapshot?.layers.find((entry) => entry.layer === viewLayer);
          if (!summary) return "尚無本層紀錄";
          return summary.cleared ? `已清空（該層靈障 ${layers[viewLayer - 1]?.barrier ?? 0} 全破）` : `剩餘靈障 ${summary.remaining}`;
        })()}
        {viewLayer < (snapshot?.layer ?? 1) ? "・已完成" : "・尚未開放"}
      </p>}

      <div className="terrace664__map" data-layout={mobile ? "portrait" : "landscape"}>
      <img className="terrace664__art" src={`${assetBase}images/farm/mountain-terrace/${mobile ? "mobile-v2" : "desktop-v2"}.webp`} alt="" draggable={false} />
      {geometry && terrain !== "drift" && <div className="terrace664__grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} role="grid"
        data-readonly={live && !readOnly ? "no" : "yes"}
        aria-label={`第 ${geometry.layer} 層${live && !readOnly ? "" : "（唯讀核定地形）"}`}>
        {order.map((slot) => {
          const cell = geometry.slots[slot];
          if (!cell) return null;
          const open = !readOnly && live && strikeable(geometry, slot) && !cell.cleared;
          return <button key={slot} type="button" role="gridcell"
            className="terrace664__cell"
            style={{gridColumn:(mobile ? cell.row : cell.col)+1,gridRow:(mobile ? cell.col : cell.row)+1}}
            data-material={cell.material}
            data-cleared={cell.cleared ? "yes" : "no"}
            data-water={cell.row === 0 ? "yes" : "no"}
            aria-label={`${MATERIAL_LABELS[cell.material]} ${cell.barrier} 靈障`}
            aria-disabled={!open || busy}
            disabled={!open || busy}
            onClick={() => void strike(slot)}>{cell.cleared ? "空" : cell.barrier}</button>;
        })}
      </div>}
      </div>

      {!layoutOnly && <><div className="terrace664__actions">
        <button type="button" onClick={() => void auto()} disabled={readOnly || busy || !live || !geometry}>自動開荒</button>
        <button type="button" onClick={() => setArmed(armed === "T04" ? null : "T04")} disabled={readOnly || busy || !live || !geometry} aria-pressed={armed === "T04"}>破岩符</button>
        <button type="button" onClick={() => void quake()} disabled={readOnly || busy || !live || !geometry}>震山符</button>
        <button type="button" onClick={() => void gonggong()} disabled={readOnly || busy || !snapshot?.buzhouOpen}>共工神石</button>
      </div>

      <p className="terrace664__quota">
        {snapshot ? `今日敲擊：印記 ${snapshot.quota.stampRemaining}・協力 ${snapshot.quota.assistRemaining}・合計 ${snapshot.quota.remaining}` : ""}
      </p>
      <p role="status" className="terrace664__message">{message}</p>

      <div className="terrace664__talents">
        <h4>天工靈符</h4>
        <ul>
          {snapshot?.effects.map((effect) => <li key={effect.id}>{effect.name}・剩 {effect.remaining}</li>)}
          {TALISMANS.map((entry) => {
            const spendable = talismanAllowed(entry.code, snapshot?.layer ?? 1);
            const active = snapshot?.effects.some((effect) => effect.id === entry.code) ?? false;
            return <li key={entry.code} data-order={entry.order}>
              <img className="terrace664__talisman-art" src={TERRACE_ART.talisman(assetBase, entry.code)} alt="" width={40} height={40} draggable={false} />
              <b>{entry.name}</b>・{entry.grade}・{entry.effect}
              <span className="terrace664__talisman-meta">（朱果 {entry.zhu}{entry.bodhi ? `／菩提 ${entry.bodhi}` : ""}・週供 {entry.weeklySupply}・週用 {entry.weeklyUseCap}・順序 {entry.order}）</span>
              {spendable && !active && <button type="button" disabled={readOnly || busy || !live || !snapshot}
                aria-pressed={entry.code === "T04" ? armed === "T04" : undefined}
                onClick={() => {
                  if (entry.code === "T04") setArmed(old => old === "T04" ? null : "T04");
                  else if (entry.code === "T06") void quake();
                  else void activate(entry.code);
                }}>{entry.code === "T04" ? "指定岩石" : entry.code === "T06" ? "使用" : "啟用"}</button>}
              {active && <span>・已啟用</span>}
              {!spendable && <span>・不周山不可用</span>}
            </li>;
          })}
        </ul>
      </div>

      <div className="terrace664__team">
        {teamCreate&&(pendingTeam||(!snapshot?.teamId&&!teamCreated))&&<div aria-label="建立隊伍">
          {confirmTeam||pendingTeam ? <>
            <p>隊伍「{draftTeam.name}」，隊徽 {draftTeam.badge}。建立隊伍將扣除 88 金幣。</p>
            <button type="button" disabled={teamBusy} onClick={()=>void createTeam()}>{pendingTeam?"重試確認同一筆":"確認建立並支付 88 金幣"}</button>
            {!pendingTeam&&<button type="button" disabled={teamBusy} onClick={()=>setConfirmTeam(false)}>取消</button>}
          </>:<>
            <label>隊伍名稱 <input maxLength={40} value={teamName} onChange={e=>setTeamName(e.target.value)}/></label>
            <label>隊徽 <select value={teamBadge} onChange={e=>setTeamBadge(Number(e.target.value))}>
              {Array.from({length:24},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}
            </select></label>
            <button type="button" disabled={!draftTeam.name} onClick={()=>setConfirmTeam(true)}>建立隊伍（88 金幣）</button>
          </>}
        </div>}
        {teamFeedback&&<p role="status">{teamFeedback}</p>}
        <h4>隊伍・席位額度</h4>
        <p className="terrace664__hint">額度記在席位，接手者立即沿用；滿編每日 {FULL_TEAM_DAILY_TAPS} 次、每週 {WEEKLY_TAPS} 次。</p>
        <ul>
          {snapshot?.seats.map((seat) => <li key={seat.seat}>
            {seat.seat}. {seat.role || SEAT_ROLE_LABELS[seatRole(seat.seat)]}・{seat.occupant}・戰力 {seat.power}
            ・每日 {dailyTapsForSeat(seat.seat)} 次（印記 {TAP_QUOTA.mark}＋協力 {seatAssistBonus(seat.seat)}）
            {seat.active ? "" : "・未在席"}
          </li>)}
        </ul>
      </div>

      <div className="terrace664__events">
        <h4>天道事件</h4>
        {eventsEnabled && live && transport.interact && snapshot && !snapshot.buzhouOpen &&
          <div className="terrace664__actions" aria-label="天道互動">
            {Object.entries(TERRACE_DAILY_ART).map(([id,label])=><button key={id} type="button"
              disabled={busy || terrain!=="verified"} onClick={()=>void openEvent(id.replace("daily-","ambient-"))}>{label}</button>)}
          </div>}
        <ul>{snapshot?.events.length ? snapshot.events.slice().reverse().map((event, index) => {
          const art = eventArtPath(assetBase, event.tier, event.label, event.code);
          return <li key={`${event.at}-${index}`}>
            {art && <img className="terrace664__event-art" src={art} alt="" width={32} height={32} draggable={false} />}
            第 {event.tier} 階・{eventArtName(event.tier, event.label, event.code) ?? event.label}・{event.label}
          </li>;
        }) : <li>尚無事件</li>}</ul>
      </div></>}
    </>}

    {tab === "boards" && <div className="terrace664__boards">
      <img className="terrace664__rankbook" src={TERRACE_ART.rankbook(assetBase, mobile)} alt="仙緣榜冊" draggable={false} />
      <p className="terrace664__hint">天工榜與破障榜各取個人最高單隊成績，兩榜不必同一隊；同心榜按隊。</p>
      {(["harmony", "craft", "breach"] as const).map((board) => <section key={board}>
        <h4>{board === "harmony" ? "同心榜" : board === "craft" ? "天工榜" : "破障榜"}</h4>
        <ol>{boards?.[board].length ? boards[board].map((row) => <li key={`${board}-${row.rank}-${row.team}`}>{row.rank}. {row.player}・{row.team}・{row.value}</li>) : <li>本週尚無名次</li>}</ol>
      </section>)}
      <section>
        <h4>核定門檻（僅顯示）</h4>
        <table className="terrace664__thresholds">
          <thead><tr><th>名次</th><th>同心榜</th><th>天工榜</th><th>破障榜</th></tr></thead>
          <tbody>
            {RANK_BANDS.map((band, index) => <tr key={`${band.from}-${band.to}`}>
              <td>{band.from === band.to ? band.from : `${band.from}–${band.to}`}</td>
              <td>{BOARD_THRESHOLDS[index].harmony ? BOARD_THRESHOLDS[index].harmony : "不新增"}</td>
              <td>{BOARD_THRESHOLDS[index].craft}</td>
              <td>{BOARD_THRESHOLDS[index].breach}</td>
            </tr>)}
          </tbody>
        </table>
      </section>
    </div>}

    {tab === "quests" && <div className="terrace664__quests">
      <section><h4>天工尋寶</h4>
        <ul>{quests?.treasureHunt.map((line) => <li key={line.code}>{line.label}：{line.progress} / {line.target}</li>) ?? <li>讀取中</li>}</ul>
      </section>
      <section><h4>破障勳章</h4>
        <ul>{quests?.medals.map((line) => {
          const art = TERRACE_ART.medal(assetBase, line.label);
          return <li key={line.code}>
            {art && <img className="terrace664__medal-art" src={art} alt="" width={36} height={36} draggable={false} />}
            {line.earned ? "已取得" : "未取得"}・{line.label}：{line.progress} / {line.target}
          </li>;
        }) ?? <li>讀取中</li>}</ul>
      </section>
    </div>}
  </section>;
}
