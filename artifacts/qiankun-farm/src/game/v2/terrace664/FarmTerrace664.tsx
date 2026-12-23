import { FarmTerraceAutoHunt } from "./FarmTerraceAutoHunt";
import type { AutoHuntApi } from "./terraceAutoHunt";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./farmTerrace664.css";
import {
  BOARD_THRESHOLDS,
  MATERIAL_LABELS,
  RANK_BANDS,
  TALISMANS,
  TERRACE_LAYERS,
  TERRACE_TOTAL_BARRIER,
  type TalismanCode,
} from "./terrace664Spec";
import { layerColumns, mobileTranspose, remainingBarrier, strikeable } from "./terrace664Grid";
import type {
  TerraceBoardsSnapshot,
  TerraceQuests,
  TerraceAmbient,
  TerraceEventIntent,
  TerraceEventOutcome,
  TerraceSnapshot,
  TerraceGonggongPanel,TerraceMutationScope,
  TerraceTalismanPanel, TerraceTalismanIntent,
  TerraceTransport,
} from "./terrace664Transport";
import { parseGonggongPanel,parseNativeGonggongReceipt,parseTerraceTalismanPanel,parseTerraceTalismanReceipt,parseTerraceEventOutcome, parseBoards, parseDamageOutcome, parseGonggongOutcome, parseQuests, parseStrikeOutcome, parseTerraceSnapshot } from "./terrace664Transport";

export type FarmTerrace664Props = {
  transport: TerraceTransport;
  /** 桌機母圖；手機沿用同一批格位轉置。 */
  assetBase: string;
  /** Isolated preview badge; production never sets this. */
  preview?: boolean; manualOnly?: boolean; joinEnabled?: boolean; eventEnabled?: boolean; boardsEnabled?:boolean; breakMedalsEnabled?:boolean; talismanEnabled?:boolean; gonggongEnabled?:boolean; autoHuntApi?: AutoHuntApi; onAutoPurchase?:()=>void;
};

type Tab = "map" | "boards" | "quests";

// Existing six daily art assets, approved labels. Manual interaction chooses
// the environment; only the server draws event occurrence, tier and reward.
const DAILY_ENVS = [
  ["ambient-01","daily-01","飲用靈泉"],["ambient-02","daily-02","沐浴淨身"],["ambient-03","daily-03","拔除雜草"],
  ["ambient-04","daily-04","疏通水道"],["ambient-05","daily-05","靜坐悟道"],["ambient-06","daily-06","照料仙樹"],
] as const;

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

export function FarmTerrace664({ transport, assetBase, preview = false, manualOnly: configuredManualOnly = false, joinEnabled = false, eventEnabled = false,boardsEnabled=false,breakMedalsEnabled=false,talismanEnabled=false,gonggongEnabled=false, autoHuntApi,onAutoPurchase }: FarmTerrace664Props) {
  const [snapshot, setSnapshot] = useState<TerraceSnapshot | null>(null);
  const manualOnly = configuredManualOnly || snapshot?.basicOnly === true;
  const [boards, setBoards] = useState<TerraceBoardsSnapshot | null>(null);
  const [boardsError,setBoardsError]=useState(false);
  const [quests, setQuests] = useState<TerraceQuests | null>(null);
  const [tab, setTab] = useState<Tab>("map");
  useEffect(()=>{if(manualOnly){if(!boardsEnabled&&tab==="boards")setTab("map");if(!breakMedalsEnabled&&tab==="quests"){setTab("map");setQuests(null);}}},[manualOnly,boardsEnabled,breakMedalsEnabled,tab]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [friendTeamId,setFriendTeamId]=useState("");
  const [eventResult,setEventResult]=useState<TerraceEventOutcome|null>(null);
  const [eventPending,setEventPending]=useState<TerraceEventIntent|null>(null);
  const [eventJournalReady,setEventJournalReady]=useState(false);
  useEffect(()=>{
    let active=true;
    setEventJournalReady(false);
    setEventPending(null);
    setEventResult(null);
    if(eventEnabled && transport.event && transport.pendingEvent) {
      void transport.pendingEvent().then(intent=>{
        if(active){setEventPending(intent);setEventJournalReady(true);}
      }).catch(()=>{if(active)setMessage("暫時無法恢復天道互動紀錄，請重新進入梯田。");});
    }
    return ()=>{active=false;};
  },[eventEnabled,transport]);
  const validTeamId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(friendTeamId.trim());
  const [panel,setPanel]=useState<TerraceTalismanPanel|null>(null);
  const [talismanPending,setTalismanPending]=useState<TerraceTalismanIntent|null>(null);
  const [talismanReady,setTalismanReady]=useState(false);
  const [panelFailed,setPanelFailed]=useState(false);

  const loadPanel=useCallback(async()=>{
    setPanel(null);setPanelFailed(false);
    if(!talismanEnabled||!transport.talismanPanel)return;
    try {setPanel(parseTerraceTalismanPanel(await transport.talismanPanel()));}
    catch {setPanelFailed(true);}
  },[talismanEnabled,transport]);
  useEffect(()=>{
    let live=true;
    setPanel(null);setTalismanReady(false);setTalismanPending(null);
    if(talismanEnabled&&transport.pendingTalisman)void transport.pendingTalisman().then(intent=>{if(live){setTalismanPending(intent);setTalismanReady(true);}}).catch(()=>{if(live)setPanelFailed(true);});
    return()=>{live=false;};
  },[talismanEnabled,transport]);
  useEffect(()=>{if(snapshot?.teamId&&snapshot.layer<=13)void loadPanel();else setPanel(null);},[snapshot,loadPanel]);
  const [stone,setStone]=useState<TerraceGonggongPanel|null>(null);
  const [stonePending,setStonePending]=useState<TerraceMutationScope|null>(null);
  const [stoneReady,setStoneReady]=useState(false);
  const [stoneReadFailed,setStoneReadFailed]=useState(false);
  const stoneScopeMatches=Boolean(stone&&snapshot?.teamId===stone.teamId&&snapshot.week===stone.week);
  const stage13Open=Boolean(gonggongEnabled&&stoneScopeMatches&&stone?.open&&stone.layer===13&&snapshot?.layer===13);
  const scopeMatches=Boolean(panel&&snapshot?.teamId===panel.teamId&&snapshot.week===panel.week&&snapshot.layer===panel.layer&&
    (panel.layer<=12||(panel.layer===13&&stage13Open)));
  const stage13Talisman=(id:TalismanCode)=>panel?.layer!==13||["T01","T02","T03","T11","T12"].includes(id);
  useEffect(()=>{
    let active=true;
    setStoneReady(false);setStonePending(null);
    if(gonggongEnabled&&transport.pendingGonggong)void transport.pendingGonggong().then(scope=>{
      if(active){setStonePending(scope);setStoneReady(true);}
    }).catch(()=>{if(active)setStoneReadFailed(true);});
    return()=>{active=false;};
  },[gonggongEnabled,transport]);
  useEffect(()=>{
    let active=true;
    setStone(null);setStoneReadFailed(false);
    if(gonggongEnabled&&snapshot?.teamId&&transport.gonggongPanel)void transport.gonggongPanel().then(result=>{
      if(active)setStone(parseGonggongPanel(result));
    }).catch(()=>{if(active)setStoneReadFailed(true);});
    return()=>{active=false;};
  },[gonggongEnabled,snapshot,transport]);
  const [armed, setArmed] = useState<"T04" | null>(null);
  useEffect(()=>{setArmed(null);},[snapshot?.teamId,snapshot?.week,snapshot?.layer,talismanEnabled]);
  const [mobile,setMobile]=useState(()=>typeof window!=="undefined"&&typeof window.matchMedia==="function"&&!window.matchMedia("(min-width: 768px)").matches);
  useEffect(()=>{if(typeof window.matchMedia!=="function")return;const q=window.matchMedia("(min-width: 768px)");const sync=()=>setMobile(!q.matches);sync();q.addEventListener?.("change",sync);return()=>q.removeEventListener?.("change",sync);},[]);
  const locked = useRef(false);

  const read = useCallback(async () => {
    try {
      setSnapshot(parseTerraceSnapshot(await transport.read()));
    } catch {
      setSnapshot(null);
      setMessage("暫時無法讀取梯田，請重試。");
    }
  }, [transport]);

  useEffect(() => {
    void read();
  }, [read]);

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

  const interact = (ambient:TerraceAmbient) => run(async()=>{
    if(!eventEnabled || !eventJournalReady || !transport.event) return;
    if(eventPending && eventPending.ambient!==ambient) return;
    if(!eventPending&&snapshot?.layer===13&&!stage13Open)return;
    const intent=eventPending??(snapshot?.teamId ? {ambient,scope:{teamId:snapshot.teamId,week:snapshot.week,layer:snapshot.layer}} : null);
    if(!intent) return;
    setEventPending(intent);
    const result=parseTerraceEventOutcome(await transport.event({...intent,requestId:crypto.randomUUID()}));
    setEventPending(null);
    setEventResult(result);
    setMessage(result.status==="ok" ? result.event.label : result.status==="none" ? "本次未觸發天道事件" :
      result.status==="daily_limit" ? "今日天道互動已達額度" : STATUS_TEXT[result.status]??"本次互動未執行");
    await read();
  });

  const joinFriend = () => run(async()=>{
    if(!joinEnabled||!transport.join||!validTeamId)return;
    const id=friendTeamId.trim().toLowerCase();
    const result=await transport.join({requestId:crypto.randomUUID(),teamId:id}) as {status?:unknown;teamId?:unknown;seat?:unknown};
    if(result?.status==="joined"&&result.teamId===id&&Number.isInteger(result.seat)){setFriendTeamId("");setMessage("\u5df2加入好友隊伍");await read();}
    else setMessage(STATUS_TEXT.unconfirmed);
  });
  const layers = useMemo(() => TERRACE_LAYERS, []);
  const geometry = useMemo(() => {
    if (!snapshot) return null;
    const spec = layers.find((entry) => entry.layer === snapshot.layer);
    if (!spec) return null;
    return {
      layer: snapshot.layer,
      cols: layerColumns(spec.slots),
      rows: Math.ceil(spec.slots / layerColumns(spec.slots)),
      slots: snapshot.slots,
    };
  }, [snapshot, layers]);

  const order = geometry && mobile ? mobileTranspose(geometry).order : geometry?.slots.map((cell) => cell.slot) ?? [];
  const columns = geometry ? (mobile ? mobileTranspose(geometry).cols : geometry.cols) : 1;

  const submitTalisman = async(intent:TerraceTalismanIntent)=>{
    setTalismanPending(intent);
    const answer=intent.id==="T04"||intent.id==="T06"?
      await transport.useDamage({requestId:crypto.randomUUID(),id:intent.id,scope:intent.scope,slot:intent.slot??null}):
      await transport.activate({requestId:crypto.randomUUID(),id:intent.id,scope:intent.scope});
    const result=parseTerraceTalismanReceipt(answer,intent);
    setPanel(null);setTalismanPending(null);setArmed(null);
    setMessage(result.status==="ok"?("activation" in result?"已排定本層果實獎勵，破障後結算":"靈符已啟用"):(STATUS_TEXT[result.status]??"靈符未使用"));
    await read();
  };
  const talismanUse=(id:TalismanCode,slot?:number|null)=>run(async()=>{
    if(!talismanEnabled||!talismanReady||!scopeMatches||!panel||talismanPending||!(panel.bag[id]!>0))return;
    if(!stage13Talisman(id)||((id==="T11"||id==="T12")&&!eventEnabled))return;
    await submitTalisman({id,scope:{teamId:panel.teamId,week:panel.week,layer:panel.layer},...(slot===undefined?{}:{slot})});
  });
  const strike = (slot: number) => run(async () => {
    if (!snapshot) return;
    if(talismanPending)return;
    if(armed==="T04"&&talismanEnabled){
      const cell=snapshot.slots.find(entry=>entry.slot===slot);
      if(!cell||cell.material!=="rock"||!scopeMatches||!panel||!(panel.bag.T04!>0)||!talismanReady)return;
      await submitTalisman({id:"T04",slot,scope:{teamId:panel.teamId,week:panel.week,layer:panel.layer}});return;
    }
    if (armed === "T04" && manualOnly) {setArmed(null);return;}
    if (armed === "T04") {
      const cell = snapshot.slots.find((entry) => entry.slot === slot);
      const outcome = parseDamageOutcome(await transport.useDamage({ requestId: crypto.randomUUID(), id: "T04", slot: cell ? cell.slot : null }));
      setMessage(STATUS_TEXT[outcome.status] ?? "已使用破岩符");
      setArmed(null);
      await read();
      return;
    }
    if (manualOnly && !snapshot.teamId) return;
    const scope = snapshot.teamId ? { teamId: snapshot.teamId, week: snapshot.week, layer: snapshot.layer } : undefined;
    const outcome = parseStrikeOutcome(await transport.strike({ requestId: crypto.randomUUID(), scope, slot, auto: false }));
    setMessage(outcome.status === "ok" ? `破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "無法敲擊");
    if (outcome.event) setMessage((previous) => `${previous}／${outcome.event!.label}`);
    await read();
  });

  const auto = () => run(async () => {
    const outcome = parseStrikeOutcome(await transport.strike({ requestId: crypto.randomUUID(), slot: null, auto: true }));
    setMessage(outcome.status === "ok" ? `自動開荒：破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "無法自動開荒");
    await read();
  });

  const commitStone=()=>run(async()=>{
    if(!gonggongEnabled||!stoneReady)return;
    const scope=stonePending??(stoneScopeMatches&&stone?.open&&stone.remaining>0?{teamId:stone.teamId,week:stone.week,layer:13}:null);
    if(!scope)return;
    setStonePending(scope);
    const result=parseNativeGonggongReceipt(await transport.gonggong({requestId:crypto.randomUUID(),scope}));
    setStonePending(null);setStone(null);
    setMessage(result.status==="ok"?`共工神石：破障 ${result.damage}、印記 +${result.marks}`:STATUS_TEXT[result.status]??"共工神石暫不可敲擊");
    await read();
  });
  const gonggong = () => run(async () => {
    const outcome = parseGonggongOutcome(await transport.gonggong({ requestId: crypto.randomUUID() }));
    setMessage(outcome.status === "ok" ? `共工神石：破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "共工神石未開啟");
    await read();
  });

  const activate = (id: TalismanCode) => run(async () => {
    const answer = (await transport.activate({ requestId: crypto.randomUUID(), id })) as { status?: string };
    setMessage(answer?.status === "ok" ? `已啟用${TALISMANS.find((entry) => entry.code === id)?.name ?? id}` : "目前無法啟用這張靈符");
    await read();
  });

  const quake = () => run(async () => {
    const outcome = parseDamageOutcome(await transport.useDamage({ requestId: crypto.randomUUID(), id: "T06", slot: null }));
    setMessage(outcome.status === "ok" ? `震山符：${outcome.targets.length} 格各破 1 點` : STATUS_TEXT[outcome.status] ?? "沒有可破的格");
    await read();
  });

  const openBoards = () => run(async () => {
    if(manualOnly && !boardsEnabled)return;
    setTab("boards");
    setBoards(null);
    setBoardsError(false);
    try{setBoards(parseBoards(await transport.boards()));}catch{setBoardsError(true);}
  });

  const openQuests = () => run(async () => {
    if(manualOnly&&!breakMedalsEnabled)return; setQuests(null);
    setTab("quests");
    setQuests(parseQuests(await transport.quests()));
  });

  const barrier = snapshot && geometry ? remainingBarrier(geometry) : 0;
  const progress = snapshot?.layers.length===12 ? Math.round((1 - snapshot.layers.reduce((sum,entry)=>sum+entry.remaining,0) / (TERRACE_TOTAL_BARRIER || 1)) * 100) : 0;

  return <section className="terrace664" aria-label="天工仙境 664 格">
    <header className="terrace664__head">
      <h3>天工仙境・仙緣梯田</h3>
      <p role="status" className="terrace664__state">
        {snapshot ? `${snapshot.layer} / 12 層・本層靈障 ${barrier}・已破 ${snapshot.clearedLayers} 層` : "讀取中"}
        {preview && <span className="terrace664__preview">隔離預覽</span>}
      </p>
      <progress max={100} value={snapshot ? Math.max(0, Math.min(100, progress)) : 0} aria-label="靈障進度" />
    </header>

    {manualOnly && joinEnabled && <div className="terrace664__actions">
      {snapshot?.teamId && <p>本隊代碼：<code>{snapshot.teamId}</code></p>}
      <label>好友隊伍代碼 <input value={friendTeamId} maxLength={36} onChange={e=>setFriendTeamId(e.target.value)} autoComplete="off" disabled={busy}/></label>
      <button type="button" disabled={!validTeamId||busy||!transport.join} onClick={()=>void joinFriend()}>加入好友隊伍</button>
    </div>}
    {autoHuntApi&&snapshot?.teamId&&<FarmTerraceAutoHunt key={snapshot.teamId+":"+snapshot.week} api={autoHuntApi} scope={{teamId:snapshot.teamId,week:snapshot.week}} onPurchase={onAutoPurchase}/>}
    {(!manualOnly||boardsEnabled||breakMedalsEnabled) && <div className="terrace664__tabs" role="tablist" aria-label="天工仙境分頁">
      <button type="button" role="tab" aria-selected={tab === "map"} onClick={() => setTab("map")}>地圖</button>
      {(!manualOnly||boardsEnabled)&&<button type="button" role="tab" aria-selected={tab === "boards"} onClick={openBoards}>三榜</button>}
      {(!manualOnly||breakMedalsEnabled) && <button type="button" role="tab" aria-selected={tab === "quests"} onClick={openQuests}>{manualOnly?"破障勳章":"尋寶與勳章"}</button>}
    </div>}

    {tab === "map" && <>
      <ol className="terrace664__layers" aria-label="十二層進度">
        {layers.map((layer) => <li key={layer.layer}
          data-state={snapshot && layer.layer < snapshot.layer ? "done" : snapshot && layer.layer === snapshot.layer ? "current" : "todo"}>
          {layer.layer}
        </li>)}
      </ol>

      <img className="terrace664__art" src={`${assetBase}images/farm/mountain-terrace/${mobile ? "mobile-v2" : "desktop-v2"}.webp`} alt="仙緣梯田母圖" draggable={false} />

      <div className="terrace664__grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(1.6rem, 1fr))` }} role="grid" aria-label={`第 ${snapshot?.layer ?? 1} 層`}>
        {order.map((slot) => {
          const cell = geometry?.slots[slot];
          if (!cell) return null;
          const open = geometry ? strikeable(geometry, slot) && !cell.cleared : false;
          return <button key={slot} type="button" role="gridcell"
            className="terrace664__cell"
            data-material={cell.material}
            data-cleared={cell.cleared ? "yes" : "no"}
            aria-label={`${MATERIAL_LABELS[cell.material]} ${cell.barrier} 靈障`}
            aria-disabled={!open || busy || Boolean(talismanPending) || (armed==="T04"&&talismanEnabled&&cell.material!=="rock")}
            disabled={!open || busy || Boolean(talismanPending) || (armed==="T04"&&talismanEnabled&&cell.material!=="rock")}
            onClick={() => void strike(slot)}>{cell.cleared ? "空" : cell.barrier}</button>;
        })}
      </div>

      {!manualOnly && <div className="terrace664__actions">
        {preview&&<button type="button" onClick={() => void auto()} disabled={busy || !snapshot}>自動開荒</button>}
        <button type="button" onClick={() => setArmed(armed === "T04" ? null : "T04")} disabled={busy || !snapshot} aria-pressed={armed === "T04"}>破岩符</button>
        <button type="button" onClick={() => void quake()} disabled={busy || !snapshot}>震山符</button>
        {!gonggongEnabled && <button type="button" onClick={() => void gonggong()} disabled={busy || !snapshot?.buzhouOpen}>共工神石</button>}
      </div>}

      {gonggongEnabled&&transport.gonggongPanel&&<section className="terrace664__actions" aria-label="共工神石">
        <h4>共工神石</h4>
        {stonePending?<button type="button" disabled={busy||!stoneReady} onClick={()=>void commitStone()}>確認共工神石未結清交易</button>:
          <>{stoneScopeMatches?<p role="status">{stone?.open?`今日神石剩餘 ${stone.remaining} 次`:"尚未開放共工神石"}</p>:<p role="status">{stoneReadFailed?"暫時無法取得共工神石狀態":"共工神石狀態尚未載入"}</p>}
          <button type="button" disabled={busy||!stoneReady||!stoneScopeMatches||!stone?.open||stone.remaining===0} onClick={()=>void commitStone()}>敲擊共工神石</button></>}
      </section>}
      <p className="terrace664__quota">
        {snapshot ? `今日敲擊：印記 ${snapshot.quota.stampRemaining}・協力 ${snapshot.quota.assistRemaining}・合計 ${snapshot.quota.remaining}` : ""}
      </p>
      <p role="status" className="terrace664__message">{message}</p>

      {talismanEnabled && transport.talismanPanel && <div className="terrace664__talents">
        <h4>天工靈符</h4>
        {talismanPending&&<button type="button" disabled={busy||!talismanReady} onClick={()=>void run(()=>submitTalisman(talismanPending))}>確認尚未結清的靈符交易</button>}
        {!scopeMatches ? <p role="status">{panelFailed?"暫時無法取得權威靈符背包":"靈符背包尚未載入"}</p>:<>
          <ul aria-label="已啟用效果">{panel?.effects.map((effect,i)=><li key={`${effect.id}-${i}`}>{effect.name} · 餘 {effect.remaining}</li>)}</ul>
          <ul aria-label="靈符背包">{TALISMANS.map(entry=>{
            const count=panel?.bag[entry.code]??0;
            return <li key={entry.code}>
              <span>{entry.name} · {entry.effect} · {count}</span>
              <button type="button" disabled={busy||!talismanReady||Boolean(talismanPending)||!count||!stage13Talisman(entry.code)||((entry.code==="T11"||entry.code==="T12")&&!eventEnabled)}
                aria-pressed={entry.code==="T04"?armed==="T04":undefined}
                onClick={()=>entry.code==="T04"?setArmed(armed==="T04"?null:"T04"):void talismanUse(entry.code,entry.code==="T06"?null:undefined)}>使用{entry.name}</button>
            </li>;
          })}</ul>
          {armed==="T04"&&<p role="status">請選擇可敲擊的岩石格</p>}
        </>}
      </div>}
      {!manualOnly && !talismanEnabled && <div className="terrace664__talents">
        <h4>天工靈符</h4>
        <ul>
          {snapshot?.effects.map((effect) => <li key={effect.id}>{effect.name}・剩 {effect.remaining}</li>)}
          {TALISMANS.filter((entry) => entry.code === "T01" || entry.code === "T03" || entry.code === "T11" || entry.code === "T12").map((entry) => (
            <li key={entry.code}>
              <button type="button" disabled={busy || !snapshot} onClick={() => void activate(entry.code)}>
                啟用{entry.name}{entry.state === "pending" ? "（待核定）" : ""}
              </button>
            </li>
          ))}
        </ul>
      </div>}

      <div className="terrace664__team">
        <h4>隊伍</h4>
        <ul>
          {snapshot?.seats.map((seat) => <li key={seat.seat}>{seat.seat}. {seat.role}・{seat.occupant}・戰力 {seat.power ?? "\u2014"}{seat.active ? "" : "・未在席"}</li>)}
        </ul>
      </div>

      <div className="terrace664__events">
        <h4>天道事件</h4>
        {eventEnabled && transport.event && <section aria-label="天道互動">
          {snapshot?.layer===13&&!stage13Open&&!eventPending&&<p role="status">不周山天道互動尚未開放。</p>}
          {eventPending && <p role="status">有一筆天道互動尚未確認，請點選原環境重試。</p>}
          {eventResult && "remaining" in eventResult && <p role="status">上次互動後剩餘 {eventResult.remaining} 次</p>}
          <div className="terrace664__daily">
            {DAILY_ENVS.map(([ambient,art,label])=><button key={ambient} type="button"
              disabled={busy||!eventJournalReady||(!snapshot?.teamId&&!eventPending)||(!eventPending&&snapshot?.layer===13&&!stage13Open)||Boolean(eventPending&&eventPending.ambient!==ambient)}
              onClick={()=>void interact(ambient)}>
              <img src={`${assetBase}images/farm/terrace/events/${art}.png`} alt="" loading="lazy"/>
              <span>{label}</span>
            </button>)}
          </div>
          {eventResult?.status==="ok" && <figure className="terrace664__event-receipt">
            <img src={`${assetBase}images/farm/terrace/events/${eventResult.event.code}.png`} alt={eventResult.event.label}/>
            <figcaption>{eventResult.event.label}</figcaption>
          </figure>}
        </section>}
        {snapshot?.basicOnly ? (eventEnabled && !eventResult ? <p>尚無本次互動回執；歷史事件未載入。</p> : null) : <ul>{snapshot?.events.length ? snapshot.events.slice().reverse().map((event, index) => <li key={`${event.at}-${index}`}>第 {event.tier} 階・{event.label}</li>) : <li>尚無事件</li>}</ul>}
      </div>
    </>}

    {tab === "boards" && (!manualOnly||boardsEnabled) && <div className="terrace664__boards">
      <p role="status">{boardsError ? "暫時無法確認三榜，請重試。" : !boards ? "正在讀取三榜……" : "本週即時榜分，尚非結算發獎結果"}</p>
      {(["harmony", "craft", "breach"] as const).map((board) => <section key={board}>
        <h4>{board === "harmony" ? "同心榜" : board === "craft" ? "天工榜" : "破障榜"}</h4>
        <ol>{boards?.[board].length ? boards[board].map((row,index) => <li key={`${board}-${row.rank}-${row.team}-${index}`}>{row.rank}. {row.player}・{row.team}・{row.value}</li>) : <li>{boards ? "本週尚無名次" : "尚未確認"}</li>}</ol>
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

    {tab === "quests" && (!manualOnly||breakMedalsEnabled) && <div className="terrace664__quests">
      {!manualOnly&&<section><h4>天工尋寶</h4>
        <ul>{quests?.treasureHunt.map((line) => <li key={line.code}>{line.label}：{line.progress} / {line.target}</li>) ?? <li>讀取中</li>}</ul>
      </section>}
      <section><h4>破障勳章</h4>
        <ul>{quests?.medals.map((line) => <li key={line.code}>{line.earned ? "已取得" : "未取得"}・{line.label}：{line.progress} / {line.target}</li>) ?? <li>讀取中</li>}</ul>
      </section>
    </div>}
  </section>;
}
