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
  TERRACE_TOTAL_BARRIER,
  WEEKLY_TAPS,
  dailyTapsForSeat,
  seatAssistBonus,
  seatRole,
  talismanAllowed,
  eventArtName,
  eventArtPath,
  TERRACE_ART,
  type TalismanCode,
} from "./terrace664Spec";
import { layerColumns, mobileTranspose, strikeable } from "./terrace664Grid";
import { useTiangongLayout } from "../useTiangongLayout";
import { TiangongSceneBackdrop } from "../TiangongSceneBackdrop";
import type { TiangongSceneCode } from "../tiangongScenes";
import { TiangongTeamJoinPanel } from "./TiangongTeamJoinPanel";
import { FarmTerraceAutoHunt, type FarmAutoHuntView } from "./FarmTerraceAutoHunt";
import { FarmTeamCreatePanel } from "./FarmTeamCreatePanel";
import { TiangongRulesPanel } from "./TiangongRulesPanel";
import { sealedLayer, terrainDrift } from "./terrace664Terrain";
import type {
  TerraceBoardsSnapshot,
  TerraceQuests,
  TerraceSnapshot,
  TerraceTransport,
} from "./terrace664Transport";
import { parseBoards, parseDamageOutcome, parseGonggongOutcome, parseJoinOutcome, parseQuests, parseStrikeOutcome, parseTerraceSnapshot } from "./terrace664Transport";

export type FarmTerrace664Props = {
  transport: TerraceTransport;
  /** 桌機母圖；手機沿用同一批格位轉置。 */
  assetBase: string;
  /** Isolated preview badge; production never sets this. */
  preview?: boolean;
};

type SceneTab = "map" | "team" | "talismans" | "events" | "boards" | "hunt" | "medals" | "join" | "rules";

/** Every 天工仙境 surface carries its own approved painting. */
export const SCENE_TABS: readonly { id: SceneTab; label: string; scene: TiangongSceneCode }[] = [
  { id: "map", label: "地圖", scene: "TG-02" },
  { id: "team", label: "隊伍", scene: "TG-04" },
  { id: "talismans", label: "靈符", scene: "TG-06" },
  { id: "events", label: "天道事件", scene: "TG-05" },
  { id: "boards", label: "三榜", scene: "TG-09" },
  { id: "hunt", label: "尋寶", scene: "TG-07" },
  { id: "medals", label: "勳章", scene: "TG-12" },
  { id: "join", label: "建隊加入", scene: "TG-03" },
  { id: "rules", label: "規則", scene: "TG-13" },
];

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

/** Only the fields the panel shows; anything else is an unconfirmed result. */
export function parseAutoView(raw: unknown): FarmAutoHuntView {
  if (!raw || typeof raw !== "object") return { state: "unavailable", entitled: false, enabled: false, runsToday: 0 };
  const value = raw as { status?: unknown; entitled?: unknown; enabled?: unknown; runs_today?: unknown };
  if (value.status === "membership_required" || value.status === "stale_week") {
    return { state: "unavailable", entitled: false, enabled: false, runsToday: 0, message: "此週隊伍資格已失效。" };
  }
  if (value.status !== "ok" || typeof value.entitled !== "boolean" || typeof value.enabled !== "boolean"
    || typeof value.runs_today !== "number") {
    return { state: "unavailable", entitled: false, enabled: false, runsToday: 0 };
  }
  return { state: "ready", entitled: value.entitled, enabled: value.enabled, runsToday: value.runs_today };
}

/** 伺服器回傳的建隊狀態，逐字對應，不由前端另行判定。 */
const CREATE_MESSAGES: Record<string, string> = {
  name_unverified: "隊名尚未通過審核。",
  name_taken: "隊名已被使用，請換一個。",
  team_limit: "本週已達三隊上限。",
  already_created: "本週已建立過隊伍。",
  weekly_closed: "本週建隊已關閉。",
  insufficient_farm_coins: "福田金幣不足 88。",
};

export function FarmTerrace664({ transport, assetBase, preview = false, sceneBackRef }: FarmTerrace664Props & {
  /** Android back consumes one scene at a time: a module screen returns to the map first. */
  sceneBackRef?: { current: (() => boolean) | null };
}) {
  const [snapshot, setSnapshot] = useState<TerraceSnapshot | null>(null);
  const [boards, setBoards] = useState<TerraceBoardsSnapshot | null>(null);
  const [quests, setQuests] = useState<TerraceQuests | null>(null);
  const [tab, setTab] = useState<SceneTab>("map");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState<"T04" | null>(null);
  // Phones get the approved mobile line so the 19-column layers never scroll sideways.
  const layout = useTiangongLayout();
  const mobile = layout === "mobile";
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
    if (!next || !transport.fixedGrid || fixedGridOff.current) {
      setTerrain("unavailable");
      setDrift([]);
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
  }, [transport]);

  useEffect(() => {
    void read();
  }, [read]);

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
    if (!snapshot) return null;
    if (viewLayer !== snapshot.layer) return sealedLayer(viewLayer);
    const spec = layers.find((entry) => entry.layer === snapshot.layer);
    if (!spec) return null;
    return {
      layer: snapshot.layer,
      cols: layerColumns(spec.slots),
      rows: Math.ceil(spec.slots / layerColumns(spec.slots)),
      slots: snapshot.slots,
    };
  }, [snapshot, layers, viewLayer]);

  const order = geometry && mobile ? mobileTranspose(geometry).order : geometry?.slots.map((cell) => cell.slot) ?? [];
  const columns = geometry ? (mobile ? mobileTranspose(geometry).cols : geometry.cols) : 1;

  const scope=snapshot?.teamId ? {teamId:snapshot.teamId,week:snapshot.week,layer:snapshot.layer} : undefined;

  const strike = (slot: number) => run(async () => {
    if (!snapshot) return;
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
    const outcome = parseStrikeOutcome(await transport.strike({ requestId: crypto.randomUUID(), scope, slot: null, auto: true }));
    setMessage(outcome.status === "ok" ? `自動開荒：破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "無法自動開荒");
    await read();
  });

  const gonggong = () => run(async () => {
    const outcome = parseGonggongOutcome(await transport.gonggong({ requestId: crypto.randomUUID(), scope }));
    setMessage(outcome.status === "ok" ? `共工神石：破障 ${outcome.damage}，印記 +${outcome.marks}` : STATUS_TEXT[outcome.status] ?? "共工神石未開啟");
    await read();
  });

  const activate = (id: TalismanCode) => run(async () => {
    const answer = (await transport.activate({ requestId: crypto.randomUUID(), scope, id })) as { status?: string };
    setMessage(answer?.status === "ok" ? `已啟用${TALISMANS.find((entry) => entry.code === id)?.name ?? id}` : "目前無法啟用這張靈符");
    await read();
  });

  const quake = () => run(async () => {
    const outcome = parseDamageOutcome(await transport.useDamage({ requestId: crypto.randomUUID(), scope, id: "T06", slot: null }));
    setMessage(outcome.status === "ok" ? `震山符：${outcome.targets.length} 格各破 1 點` : STATUS_TEXT[outcome.status] ?? "沒有可破的格");
    await read();
  });

  const [joinStatus, setJoinStatus] = useState("");

  const [autoView, setAutoView] = useState<FarmAutoHuntView>({ state: "loading", entitled: false, enabled: false, runsToday: 0 });
  // A later team or week must not be overwritten by an older reply.
  const autoSequence = useRef(0);
  const autoRequestId = useRef("");

  const loadAuto = () => run(async () => {
    const sequence = ++autoSequence.current;
    if (!transport.autoStatus || !scope?.teamId || !scope?.week) {
      if (sequence === autoSequence.current) setAutoView({ state: "unavailable", entitled: false, enabled: false, runsToday: 0 });
      return;
    }
    try {
      const next = parseAutoView(await transport.autoStatus({ teamId: scope.teamId, week: scope.week }));
      if (sequence === autoSequence.current) setAutoView(next);
    } catch {
      if (sequence === autoSequence.current) setAutoView(previous => ({ ...previous, state: "unavailable" }));
    }
  });

  const [createStatus, setCreateStatus] = useState("");
  const createRequestId = useRef("");

  // 同一次建隊重試沿用同一個 request id；名稱與徽章未變就不換鍵。
  const createTeam = transport.createTeam ? (input: { name: string; badge: number }) => run(async () => {
    const requestId = createRequestId.current || crypto.randomUUID();
    createRequestId.current = requestId;
    setCreateStatus("");
    try {
      const answer = (await transport.createTeam!({ requestId, ...input })) as { status?: string; error?: string };
      if (answer?.status === "created") {
        createRequestId.current = "";
        setCreateStatus("隊伍已建立，隊長入第 1 席，扣除 88 金幣。");
        await read();
        return;
      }
      const reason = (answer as { status?: string } | undefined)?.status;
      setCreateStatus(CREATE_MESSAGES[reason ?? ""] ?? "未能確認建隊結果，請以同一筆重試。");
    } catch {
      setCreateStatus("未能確認建隊結果，請以同一筆重試。");
    }
  }) : undefined;

  const toggleAuto = transport.autoToggle ? (next: boolean) => run(async () => {
    if (!scope?.teamId || !scope?.week) return;
    // The same request id is retried until the authority confirms it.
    const requestId = autoRequestId.current || crypto.randomUUID();
    autoRequestId.current = requestId;
    try {
      const result = parseAutoView(await transport.autoToggle!({ requestId, teamId: scope.teamId, week: scope.week, enabled: next }));
      if (result.state === "ready") {
        autoRequestId.current = "";
        await loadAuto();
      } else {
        setAutoView(previous => ({ ...previous, message: next ? "未能確認啟用結果，請重試。" : "未能確認停用結果，請重試。" }));
      }
    } catch {
      setAutoView(previous => ({ ...previous, message: "未能確認結果，請以同一筆重試。" }));
    }
  }) : undefined;

  useEffect(() => {
    if (tab !== "join") return;
    loadAuto();
  }, [tab, scope?.teamId, scope?.week]);


  const joinTeam = transport.join ? () => run(async () => {
    const outcome = parseJoinOutcome(await transport.join!({ requestId: crypto.randomUUID(), scope }));
    setJoinStatus(outcome.status);
    await read();
  }) : undefined;

  const [matchStatus, setMatchStatus] = useState("");

  const matchTeam = transport.match ? () => run(async () => {
    try {
      const outcome = parseJoinOutcome(await transport.match!({ requestId: crypto.randomUUID(), scope }));
      setMatchStatus(outcome.status);
      await read();
    } catch { setMatchStatus("配隊結果未確認，請以同一筆重試。"); }
  }) : undefined;

  const openBoards = () => run(async () => {
    if (!boards) setBoards(parseBoards(await transport.boards()));
  });

  const openQuests = () => run(async () => {
    if (!quests) setQuests(parseQuests(await transport.quests()));
  });

  useEffect(() => {
    if (tab === "boards") void openBoards();
    if (tab === "hunt" || tab === "medals") void openQuests();
  }, [tab]);

  const barrier = snapshot ? snapshot.slots.reduce((sum, cell) => sum + Math.max(0, cell.barrier), 0) : 0;
  const progress = snapshot ? Math.round((1 - barrier / (TERRACE_TOTAL_BARRIER || 1)) * 100) : 0;

  useEffect(() => {
    if (!sceneBackRef) return;
    sceneBackRef.current = () => {
      if (tab === "map") return false;
      setTab("map");
      return true;
    };
    return () => { if (sceneBackRef) sceneBackRef.current = null; };
  }, [sceneBackRef, tab]);

  const active = SCENE_TABS.find(entry => entry.id === tab) ?? SCENE_TABS[0];

  return <section className="terrace664" data-layout={layout} data-scene-tab={tab} data-scene={active.scene} aria-label="天工仙境 664 格">
    <header className="terrace664__head">
      <h3>天工仙境・仙緣梯田</h3>
      <p role="status" className="terrace664__state">
        {snapshot ? `${snapshot.layer} / 12 層・本層靈障 ${barrier}・已破 ${snapshot.clearedLayers} 層` : "讀取中"}
        {preview && <span className="terrace664__preview">隔離預覽</span>}
      </p>
      <progress max={100} value={snapshot ? Math.max(0, Math.min(100, progress)) : 0} aria-label="靈障進度" />
    </header>

    <div className="terrace664__tabs" role="tablist" aria-label="天工仙境場景">
      {SCENE_TABS.map(entry => <button key={entry.id} type="button" role="tab"
        aria-selected={tab === entry.id} data-scene={entry.scene} onClick={() => setTab(entry.id)}>
        {entry.label}
      </button>)}
    </div>
    {tab !== "map" && <button type="button" className="terrace664__back" onClick={() => setTab("map")}>返回地圖</button>}
    <TiangongSceneBackdrop scene={active.scene} className="terrace664__scene">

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

      {viewLayer !== snapshot?.layer && <p className="terrace664__layer-note">
        第 {viewLayer} 層・{(() => {
          const summary = snapshot?.layers.find((entry) => entry.layer === viewLayer);
          if (!summary) return "尚無本層紀錄";
          return summary.cleared ? `已清空（該層靈障 ${layers[viewLayer - 1]?.barrier ?? 0} 全破）` : `剩餘靈障 ${summary.remaining}`;
        })()}
        {viewLayer < (snapshot?.layer ?? 1) ? "・已完成" : "・尚未開放"}
      </p>}

      <img className="terrace664__art" src={`${assetBase}images/farm/mountain-terrace/${mobile ? "mobile-v2" : "desktop-v2"}.webp`} alt="仙緣梯田母圖" draggable={false} />

      {geometry && terrain !== "drift" && <div className="terrace664__grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(1.6rem, 1fr))` }} role="grid"
        data-readonly={live ? "no" : "yes"}
        aria-label={`第 ${geometry.layer} 層${live ? "" : "（唯讀核定地形）"}`}>
        {order.map((slot) => {
          const cell = geometry.slots[slot];
          if (!cell) return null;
          const open = live && strikeable(geometry, slot) && !cell.cleared;
          return <button key={slot} type="button" role="gridcell"
            className="terrace664__cell"
            data-material={cell.material}
            data-cleared={cell.cleared ? "yes" : "no"}
            data-water={cell.row === 0 ? "yes" : "no"}
            aria-label={`${MATERIAL_LABELS[cell.material]} ${cell.barrier} 靈障`}
            aria-disabled={!open || busy}
            disabled={!open || busy}
            onClick={() => void strike(slot)}>{cell.cleared ? "空" : cell.barrier}</button>;
        })}
      </div>}

      <div className="terrace664__actions">
        <button type="button" onClick={() => void auto()} disabled={busy || !snapshot}>自動開荒</button>
        <button type="button" onClick={() => setArmed(armed === "T04" ? null : "T04")} disabled={busy || !snapshot} aria-pressed={armed === "T04"}>破岩符</button>
        <button type="button" onClick={() => void quake()} disabled={busy || !snapshot}>震山符</button>
        <button type="button" onClick={() => void gonggong()} disabled={busy || !snapshot?.buzhouOpen}>共工神石</button>
      </div>

      <p className="terrace664__quota">
        {snapshot ? `今日敲擊：印記 ${snapshot.quota.stampRemaining}・協力 ${snapshot.quota.assistRemaining}・合計 ${snapshot.quota.remaining}` : ""}
      </p>
      <p role="status" className="terrace664__message">{message}</p>

    </>}

    {tab === "talismans" && <>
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
              {spendable && !active && <button type="button" disabled={busy || !snapshot} onClick={() => void activate(entry.code)}>啟用</button>}
              {active && <span>・已啟用</span>}
              {!spendable && <span>・不周山不可用</span>}
            </li>;
          })}
        </ul>
      </div>

    </>}

    {tab === "team" && <>
      <div className="terrace664__team">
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

    </>}

    {tab === "events" && <>
      <div className="terrace664__events">
        <h4>天道事件</h4>
        <ul>{snapshot?.events.length ? snapshot.events.slice().reverse().map((event, index) => {
          const art = eventArtPath(assetBase, event.tier, event.label, event.code);
          return <li key={`${event.at}-${index}`}>
            {art && <img className="terrace664__event-art" src={art} alt="" width={32} height={32} draggable={false} />}
            第 {event.tier} 階・{eventArtName(event.tier, event.label, event.code) ?? event.label}・{event.label}
          </li>;
        }) : <li>尚無事件</li>}</ul>
      </div>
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

    {tab === "hunt" && <div className="terrace664__quests">
      <section><h4>天工尋寶</h4>
        <ul>{quests?.treasureHunt.map((line) => <li key={line.code}>{line.label}：{line.progress} / {line.target}</li>) ?? <li>讀取中</li>}</ul>
      </section>
    </div>}

    {tab === "medals" && <div className="terrace664__quests">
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

    {tab === "join" && <TiangongTeamJoinPanel
      seats={snapshot?.seats ?? []}
      quota={snapshot?.quota ?? null}
      onJoin={joinTeam}
      joining={busy}
      status={joinStatus}
      onMatch={matchTeam}
      matching={busy}
      matchStatus={matchStatus}
    />}
    {tab === "join" && <FarmTeamCreatePanel
      busy={busy}
      message={createStatus}
      onSubmit={createTeam}
    />}
    {tab === "join" && <FarmTerraceAutoHunt
      view={autoView}
      busy={busy}
      onToggle={toggleAuto}
    />}
    {tab === "rules" && <TiangongRulesPanel/>}
    </TiangongSceneBackdrop>
  </section>;
}
