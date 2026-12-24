import { FarmTerraceAutoHunt } from "./FarmTerraceAutoHunt";
import type { AutoHuntApi } from "./terraceAutoHunt";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { TiangongSceneBackdrop } from "../TiangongSceneBackdrop";
import type { TiangongSceneCode } from "../tiangongScenes";
import { TiangongRulesPanel } from "./TiangongRulesPanel";
import "./farmTerrace664.css";
import {
  BOARD_THRESHOLDS,
  MATERIAL_LABELS,
  RANK_BANDS,
  TALISMANS,
  TERRACE_LAYERS,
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
  /** Layout-only slots: the surrounding authenticated view retains its existing authority/transport. */
  mapEnabled?: boolean;
  teamApplication?: ReactNode;
  teamBenefits?: ReactNode;
  randomMatchPanel?: ReactNode;
  nameDeedPanel?: ReactNode;
  chestPanel?: ReactNode;
  fruitShop?: ReactNode | ((backToMap:()=>void)=>ReactNode);
  treasureDisplay?: ReactNode | ((backToMap:()=>void)=>ReactNode);
  onReturn?: ()=>void;
  initialTab?: Tab;
};

type Tab = "map" | "join" | "team" | "match" | "nameDeed" | "events" | "talismans" | "hunt" | "chest" | "boards" | "fruit" | "collection" | "medals" | "rules" | "auto" | "gonggong";

const SCENES: Readonly<Record<Tab,{label:string;scene:TiangongSceneCode}>> = {
  map:{label:"仙緣梯田",scene:"TG-02"},
  join:{label:"隊名申請與建隊",scene:"TG-03"},
  match:{label:"隨機配隊",scene:"TG-03"},
  nameDeed:{label:"仙緣名契",scene:"TG-04"},
  team:{label:"隊伍管理",scene:"TG-04"},
  events:{label:"天道事件",scene:"TG-05"},
  talismans:{label:"天工靈符",scene:"TG-06"},
  hunt:{label:"天工尋寶",scene:"TG-07"},
  chest:{label:"天工寶箱",scene:"TG-08"},
  boards:{label:"三榜",scene:"TG-09"},
  fruit:{label:"仙果寶閣",scene:"TG-10"},
  collection:{label:"仙緣珍藏",scene:"TG-11"},
  medals:{label:"破障勳章",scene:"TG-12"},
  rules:{label:"規則說明",scene:"TG-13"},
  auto:{label:"自動開荒",scene:"TG-04"},
  gonggong:{label:"共工神石",scene:"TG-02"},
};

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SEAT_LABELS:Record<string,string>={ captain:"隊長",deputy:"副隊長",overseer:"監工",supervisor:"監工",member:"隊員",general:"隊員" };
const MEDAL_ASSET_BY_LABEL:Record<string,string>={"無極":"medal-limitless.png","撼岳":"medal-move-mountain.png","破障":"medal-open-mountain.png"};
function medalAsset(label:string): string|undefined {
  return Object.entries(MEDAL_ASSET_BY_LABEL).find(([name])=>label.includes(name))?.[1];
}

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

export function FarmTerrace664({ transport, assetBase, preview = false, manualOnly: configuredManualOnly = false, joinEnabled = false, eventEnabled = false,boardsEnabled=false,breakMedalsEnabled=false,talismanEnabled=false,gonggongEnabled=false, autoHuntApi,onAutoPurchase, mapEnabled=true, teamApplication, teamBenefits, randomMatchPanel, nameDeedPanel, chestPanel, fruitShop, treasureDisplay, onReturn, initialTab }: FarmTerrace664Props) {
  const [snapshot, setSnapshot] = useState<TerraceSnapshot | null>(null);
  const manualOnly = configuredManualOnly || snapshot?.basicOnly === true;
  const [boards, setBoards] = useState<TerraceBoardsSnapshot | null>(null);
  const [boardsError,setBoardsError]=useState(false);
  const [quests, setQuests] = useState<TerraceQuests | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab ?? (mapEnabled ? "map" : "join"));
  const available: Tab[] = [
    ...(mapEnabled?["map" as const]:[]),
    ...(teamApplication||joinEnabled?["join" as const]:[]),
    ...(randomMatchPanel||teamBenefits?["match" as const]:[]),
    ...(nameDeedPanel?["nameDeed" as const]:[]),
    ...(mapEnabled?["team" as const]:[]),
    ...(mapEnabled&&eventEnabled?["events" as const]:[]),
    ...(mapEnabled&&(!manualOnly||talismanEnabled)?["talismans" as const]:[]),
    ...(mapEnabled&&autoHuntApi?["auto" as const]:[]),
    ...(mapEnabled&&(!manualOnly||gonggongEnabled)?["gonggong" as const]:[]),
    ...((mapEnabled&&(!manualOnly||breakMedalsEnabled))?["hunt" as const]:[]),
    ...(chestPanel?["chest" as const]:[]),
    ...(mapEnabled&&(!manualOnly||boardsEnabled)?["boards" as const]:[]),
    ...(fruitShop?["fruit" as const]:[]),
    ...(treasureDisplay?["collection" as const]:[]),
    ...(mapEnabled&&(!manualOnly||breakMedalsEnabled)?["medals" as const]:[]),
    "rules",
  ];
  const homeTab:Tab=mapEnabled?"map":(["join","match","nameDeed","fruit","collection","chest","rules"] as const).find(entry=>available.includes(entry))??"rules";
  const activeTab=available.includes(tab)?tab:homeTab;
  useEffect(()=>{if(activeTab!==tab)setTab(activeTab);},[activeTab,tab]);
  const backToMap=()=>setTab(homeTab);
  // The team-name request keeps an in-flight request ID in component state.
  // Mount only on first entry, then keep that state alive across scene navigation.
  const [joinVisited,setJoinVisited]=useState(activeTab==="join");
  useEffect(()=>{if(activeTab==="join")setJoinVisited(true);},[activeTab]);
  const [showTeamCode,setShowTeamCode]=useState(false);
  const [copyNotice,setCopyNotice]=useState("");
  useEffect(()=>{setShowTeamCode(false);setCopyNotice("");},[snapshot?.teamId]);
  const copyTeamCode=async()=>{
    const code=snapshot?.teamId;
    if(!code)return;
    try {await navigator.clipboard.writeText(code);setCopyNotice("隊伍代碼已複製");}
    catch {setShowTeamCode(true);setCopyNotice("請長按或選取代碼複製");}
  };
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
    if(mapEnabled && eventEnabled && transport.event && transport.pendingEvent) {
      void transport.pendingEvent().then(intent=>{
        if(active){setEventPending(intent);setEventJournalReady(true);}
      }).catch(()=>{if(active)setMessage("暫時無法恢復天道互動紀錄，請重新進入梯田。");});
    }
    return ()=>{active=false;};
  },[eventEnabled,transport,mapEnabled]);
  const validTeamId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(friendTeamId.trim());
  const [panel,setPanel]=useState<TerraceTalismanPanel|null>(null);
  const [talismanPending,setTalismanPending]=useState<TerraceTalismanIntent|null>(null);
  const [talismanReady,setTalismanReady]=useState(false);
  const [panelFailed,setPanelFailed]=useState(false);

  const loadPanel=useCallback(async()=>{
    setPanel(null);setPanelFailed(false);
    if(!mapEnabled||!talismanEnabled||!transport.talismanPanel)return;
    try {setPanel(parseTerraceTalismanPanel(await transport.talismanPanel()));}
    catch {setPanelFailed(true);}
  },[talismanEnabled,transport,mapEnabled]);
  useEffect(()=>{
    let live=true;
    setPanel(null);setTalismanReady(false);setTalismanPending(null);
    if(mapEnabled&&talismanEnabled&&transport.pendingTalisman)void transport.pendingTalisman().then(intent=>{if(live){setTalismanPending(intent);setTalismanReady(true);}}).catch(()=>{if(live)setPanelFailed(true);});
    return()=>{live=false;};
  },[talismanEnabled,transport,mapEnabled]);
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
    if(mapEnabled&&gonggongEnabled&&transport.pendingGonggong)void transport.pendingGonggong().then(scope=>{
      if(active){setStonePending(scope);setStoneReady(true);}
    }).catch(()=>{if(active)setStoneReadFailed(true);});
    return()=>{active=false;};
  },[gonggongEnabled,transport,mapEnabled]);
  useEffect(()=>{
    let active=true;
    setStone(null);setStoneReadFailed(false);
    if(mapEnabled&&gonggongEnabled&&snapshot?.teamId&&transport.gonggongPanel)void transport.gonggongPanel().then(result=>{
      if(active)setStone(parseGonggongPanel(result));
    }).catch(()=>{if(active)setStoneReadFailed(true);});
    return()=>{active=false;};
  },[gonggongEnabled,snapshot,transport,mapEnabled]);
  const [armed, setArmed] = useState<"T04" | null>(null);
  useEffect(()=>{setArmed(null);},[snapshot?.teamId,snapshot?.week,snapshot?.layer,talismanEnabled]);
  const [mobile,setMobile]=useState(()=>typeof window!=="undefined"&&typeof window.matchMedia==="function"&&!window.matchMedia("(min-width: 768px)").matches);
  useEffect(()=>{if(typeof window.matchMedia!=="function")return;const q=window.matchMedia("(min-width: 768px)");const sync=()=>setMobile(!q.matches);sync();q.addEventListener?.("change",sync);return()=>q.removeEventListener?.("change",sync);},[]);
  const locked = useRef(false);

  const read = useCallback(async () => {
    if(!mapEnabled){setSnapshot(null);return;}
    try {
      setSnapshot(parseTerraceSnapshot(await transport.read()));
    } catch {
      setSnapshot(null);
      setMessage("暫時無法讀取梯田，請重試。");
    }
  }, [transport,mapEnabled]);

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

  const openQuests = (target:"hunt"|"medals") => run(async () => {
    if(manualOnly&&!breakMedalsEnabled)return; setQuests(null);
    setTab(target);
    setQuests(parseQuests(await transport.quests()));
  });

  const chooseTab=(target:Tab)=>{
    if(!available.includes(target))return;
    if(target==="boards"){void openBoards();return;}
    if(target==="hunt"||target==="medals"){void openQuests(target);return;}
    setTab(target);
  };
  const armRock=()=>{
    if(armed==="T04"){setArmed(null);return;}
    setArmed("T04");setTab("map");
  };
  const barrier = snapshot && geometry ? remainingBarrier(geometry) : 0;

  const currentScene=SCENES[activeTab];
  const quotaText=snapshot?`今日敲擊：印記 ${snapshot.quota.stampRemaining}・協力 ${snapshot.quota.assistRemaining}・合計 ${snapshot.quota.remaining}`:"尚無可核對的每日額度";
  return <section className="terrace664" data-scene={currentScene.scene} data-tab={activeTab} data-layout={mobile?"mobile":"desktop"} aria-label="天工仙境 664 格">
    <header className="terrace664__head">
      <div className="terrace664__head-line">
        <h3>天工仙境・{currentScene.label}</h3>
        {activeTab!==homeTab&&<button className="terrace664__back" type="button" onClick={backToMap}>{mapEnabled?"返回梯田":`返回${SCENES[homeTab].label}`}</button>}
        {onReturn&&<button className="terrace664__back" type="button" onClick={onReturn}>返回入口</button>}
      </div>
      {mapEnabled&&<div className="terrace664__head-stats">
        <p role="status" className="terrace664__state">
          {snapshot?`${snapshot.layer} / 12 層・本層靈障 ${barrier}・已破 ${snapshot.clearedLayers} 層`:"讀取中"}
          {preview&&<span className="terrace664__preview">隔離預覽</span>}
        </p>
        <p className="terrace664__quota">{quotaText}</p>
      </div>}
      {message&&<p role="status" className="terrace664__message">{message}</p>}
    </header>
    <TiangongSceneBackdrop scene={currentScene.scene} className="terrace664__scene">
      {activeTab==="map"&&mapEnabled&&<div className="terrace664__map">
        <ol className="terrace664__layers" aria-label="十二層進度">
          {layers.map(layer=><li key={layer.layer} data-state={snapshot&&layer.layer<snapshot.layer?"done":snapshot&&layer.layer===snapshot.layer?"current":"todo"} aria-current={snapshot?.layer===layer.layer?"step":undefined}>{layer.layer}</li>)}
        </ol>
        {armed==="T04"&&<p role="status" className="terrace664__armed">請選擇可敲擊的岩石格 <button type="button" onClick={()=>setArmed(null)}>取消破岩符</button></p>}
        <div className="terrace664__map-visual">
          {snapshot?.layer===13?<div className="terrace664__map-notice">十二層已破障完成{gonggongEnabled&&<button type="button" onClick={()=>chooseTab("gonggong")}>前往共工神石</button>}</div>:!snapshot||(!snapshot.teamId&&manualOnly)?<div className="terrace664__map-notice">{snapshot?"尚未加入隊伍":"等待伺服器梯田資料"}</div>:null}
      <div className="terrace664__grid" style={{"--terrace-cols":columns,"--terrace-rows":geometry ? (mobile?mobileTranspose(geometry).rows:geometry.rows) : 1} as CSSProperties} role="grid" aria-label={`第 ${snapshot?.layer ?? 1} 層`}>
        {order.map((slot) => {
          const cell = geometry?.slots[slot];
          if (!cell) return null;
          const open = geometry ? strikeable(geometry, slot) && !cell.cleared : false;
          return <button key={slot} type="button" role="gridcell"
            className="terrace664__cell"
            data-material={cell.material}
            data-cleared={cell.cleared ? "yes" : "no"}
            aria-label={`${MATERIAL_LABELS[cell.material]} ${cell.barrier} 靈障`}
            aria-disabled={!open || (manualOnly&&!snapshot?.teamId) || busy || Boolean(talismanPending) || (armed==="T04"&&talismanEnabled&&cell.material!=="rock")}
            disabled={!open || (manualOnly&&!snapshot?.teamId) || busy || Boolean(talismanPending) || (armed==="T04"&&talismanEnabled&&cell.material!=="rock")}
            onClick={() => void strike(slot)}>
              {!cell.cleared && <img className="terrace664__terrain-art" src={`${assetBase}images/farm/terrace/terrain/${cell.material}.webp`} alt="" draggable={false}/>}
              <span className="terrace664__barrier-value">{cell.cleared ? "空" : cell.barrier}</span>
            </button>;
        })}
      </div>
        </div>
      </div>}
      <div className="terrace664__detail" hidden={activeTab==="map"}>
        {available.includes("join")&&(joinVisited||activeTab==="join")&&<section hidden={activeTab!=="join"} aria-label="隊名申請與建隊" className="terrace664__panel">
          {teamApplication}
          {joinEnabled&&<div className="terrace664__actions terrace664__join">
            <label>好友隊伍代碼 <input value={friendTeamId} maxLength={36} onChange={e=>setFriendTeamId(e.target.value)} autoComplete="off" disabled={busy}/></label>
            <button type="button" disabled={!validTeamId||busy||!transport.join} onClick={()=>void joinFriend()}>加入好友隊伍</button>
          </div>}
        </section>}
        {activeTab==="match"&&(randomMatchPanel??teamBenefits)}
        {activeTab==="nameDeed"&&nameDeedPanel}
        {activeTab==="team"&&<section className="terrace664__team" aria-label="隊伍管理">
          {snapshot?.teamId&&<div className="terrace664__actions">
            <button type="button" onClick={()=>void copyTeamCode()}>複製本隊代碼</button>
            {showTeamCode&&<label>本隊代碼（可手動複製）<input value={snapshot.teamId} readOnly onFocus={e=>e.currentTarget.select()}/></label>}
            {copyNotice&&<p role="status">{copyNotice}</p>}
          </div>}
          {snapshot?.teamName&&<h3>{snapshot.teamName}</h3>}<p>{snapshot?`已入席 ${snapshot.seats.length} 人`:"尚未確認隊伍資料"}</p>
          <ul>{snapshot?.seats.map(seat=><li key={seat.seat}><span>{seat.seat}. {SEAT_LABELS[seat.role]??seat.role}</span><span>{UUID.test(seat.occupant)?(seat.active?"已入席":"未在席"):seat.occupant}</span><span>{seat.powerPreview ? <>{seat.powerPreview.fresh?"戰力預估":"上次核定戰力預估"} {seat.powerPreview.min}–{seat.powerPreview.max}<small className="terrace664__power-as-of">資格同步 {new Date(seat.powerPreview.qualificationAsOf).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false})}</small></> : seat.power===null ? "戰力待同步" : `戰力 ${seat.power}`}{seat.active?"":"・未在席"}</span></li>)}</ul>
        </section>}
        {activeTab==="auto"&&autoHuntApi&&<>{snapshot?.teamId?<FarmTerraceAutoHunt key={snapshot.teamId+":"+snapshot.week} api={autoHuntApi} scope={{teamId:snapshot.teamId,week:snapshot.week}} onPurchase={onAutoPurchase}/>:<p>請先加入本週隊伍。</p>}</>}
        {activeTab==="gonggong"&&<>
      {(stage13Open || (!manualOnly && !gonggongEnabled && snapshot?.buzhouOpen)) && <img className="terrace664__gonggong-art" src={`${assetBase}images/farm/terrace/terrain/gonggong.webp`} alt="共工神石" draggable={false}/>}
      {gonggongEnabled&&transport.gonggongPanel&&<section className="terrace664__actions" aria-label="共工神石">
        {stonePending?<button type="button" disabled={busy||!stoneReady} onClick={()=>void commitStone()}>確認共工神石未結清交易</button>:
          <>{stoneScopeMatches?<p role="status">{stone?.open?`今日神石剩餘 ${stone.remaining} 次`:"破障全部十二層後開放共工神石"}</p>:<p role="status">{stoneReadFailed?"暫時無法取得共工神石狀態":"共工神石狀態尚未載入"}</p>}
          <button type="button" disabled={busy||!stoneReady||!stoneScopeMatches||!stone?.open||stone.remaining===0} onClick={()=>void commitStone()}>敲擊共工神石</button></>}
      </section>}
          {!manualOnly&&!gonggongEnabled&&<button type="button" onClick={()=>void gonggong()} disabled={busy||!snapshot?.buzhouOpen}>敲擊共工神石</button>}
        </>}
        {activeTab==="talismans"&&<>
          {!manualOnly&&!talismanEnabled&&<div className="terrace664__actions">
            {preview&&<button type="button" onClick={()=>void auto()} disabled={busy||!snapshot}>自動開荒</button>}
            <button type="button" onClick={armRock} disabled={busy||!snapshot} aria-pressed={armed==="T04"}>破岩符</button>
            <button type="button" onClick={()=>void quake()} disabled={busy||!snapshot}>震山符</button>
          </div>}
      {talismanEnabled && transport.talismanPanel && <div className="terrace664__talents">
        {talismanPending&&<button type="button" disabled={busy||!talismanReady} onClick={()=>void run(()=>submitTalisman(talismanPending))}>確認尚未結清的靈符交易</button>}
        {!scopeMatches ? <p role="status">{panelFailed?"暫時無法取得權威靈符背包":"靈符背包尚未載入"}</p>:<>
          <ul aria-label="已啟用效果">{panel?.effects.map((effect,i)=><li key={`${effect.id}-${i}`}>{effect.name} · 餘 {effect.remaining}</li>)}</ul>
          <ul aria-label="靈符背包">{TALISMANS.map(entry=>{
            const count=panel?.bag[entry.code]??0;
            return <li key={entry.code}>
              <img className="terrace664__item-art" src={`${assetBase}images/farm/terrace/talismans/${entry.code}.png`} alt="" draggable={false}/><span>{entry.name} · {entry.effect} · {count}</span>
              <button type="button" disabled={busy||!talismanReady||Boolean(talismanPending)||!count||!stage13Talisman(entry.code)||((entry.code==="T11"||entry.code==="T12")&&!eventEnabled)}
                aria-pressed={entry.code==="T04"?armed==="T04":undefined}
                onClick={()=>entry.code==="T04"?armRock():void talismanUse(entry.code,entry.code==="T06"?null:undefined)}>使用{entry.name}</button>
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

        </>}
        {activeTab==="events"&&<>
      <div className="terrace664__events">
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
    {activeTab === "boards" && (!manualOnly||boardsEnabled) && <div className="terrace664__boards">
      <p role="status">{boardsError ? "暫時無法確認三榜，請重試。" : !boards ? "正在讀取三榜……" : boards.awaitingEpoch ? `本期榜分尚未啟榜，下期開放日期：${boards.awaitingEpoch.availableFrom}。不影響梯田正常遊玩。` : "本週即時榜分，尚非結算發獎結果"}</p>{boardsError&&<button type="button" onClick={()=>void openBoards()} disabled={busy}>重新讀取三榜</button>}
      {(["harmony", "craft", "breach"] as const).map((board) => <section key={board}>
        <h4>{board === "harmony" ? "同心榜" : board === "craft" ? "天工榜" : "破障榜"}</h4>
        <ol>{boards?.[board].length ? boards[board].map((row,index) => <li key={`${board}-${row.rank}-${row.team}-${index}`}>{row.rank}. {row.player}・{row.team}・{row.value}</li>) : <li>{boards?.awaitingEpoch ? "尚未啟榜" : boards ? "本週尚無名次" : "尚未確認"}</li>}</ol>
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
        {activeTab==="hunt"&&(!manualOnly||breakMedalsEnabled)&&<section className="terrace664__quests" aria-label="天工尋寶">
          <p>{quests?"本週尋寶紀錄":"正在讀取尋寶紀錄……"}</p>
          <ul>{quests?.treasureHunt.length?quests.treasureHunt.map(line=><li key={line.code}>{line.label}：{line.progress} / {line.target}</li>):<li>{quests?"尚無可確認的尋寶紀錄":"讀取中"}</li>}</ul>
        </section>}
        {activeTab==="chest"&&chestPanel}
        {activeTab==="fruit"&&(typeof fruitShop==="function"?fruitShop(backToMap):fruitShop)}
        {activeTab==="collection"&&(typeof treasureDisplay==="function"?treasureDisplay(backToMap):treasureDisplay)}
        {activeTab==="medals"&&(!manualOnly||breakMedalsEnabled)&&<section className="terrace664__quests" aria-label="破障勳章">
          <ul>{quests?.medals.map(line=><li key={line.code}>{medalAsset(line.label)&&<img className="terrace664__item-art" src={`${assetBase}images/farm/terrace/medals/${medalAsset(line.label)}`} alt="" draggable={false}/>}<span>{line.earned?"已取得":"未取得"}・{line.label}：{line.progress} / {line.target}</span></li>)??<li>讀取中</li>}</ul>
        </section>}
        {activeTab==="rules"&&<TiangongRulesPanel/>}
      </div>
    </TiangongSceneBackdrop>
    <div className="terrace664__tabs" role="tablist" aria-label="天工仙境場景">
      {available.map(entry=><button key={entry} type="button" role="tab" aria-selected={activeTab===entry} data-scene={SCENES[entry].scene} onClick={()=>chooseTab(entry)} disabled={busy&&(entry==="boards"||entry==="hunt"||entry==="medals")}>{entry==="map"?"梯田地圖":SCENES[entry].label}</button>)}
    </div>
  </section>;
}
