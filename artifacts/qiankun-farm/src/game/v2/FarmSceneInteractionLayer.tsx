import { farmArtworkUrl } from "./farmArtworkAliases";
import { MOBILE_POT_VISIBLE_FOOT } from "./mobilePotPedestals";
import type { CSSProperties } from "react";
import { FarmActiveTalismans } from "./FarmActiveTalismans";
import { FarmCaveDisplayBrowser, FarmCaveLingyunPanel } from "./FarmCaveLingyunPanel";
import type { CaveLingyunSnapshot } from "./caveLingyunSnapshot";
import type { FarmActiveTalismanEffects } from "./treasureBagInventory";
import { FarmFieldCropArt, getFarmCropStage } from "./FarmFieldCropArt";
import { useCallback, useEffect, useId, useState, useRef, type Ref } from "react";
import { MOBILE_DECK_LABEL_Y, MOBILE_DECK_VISIBLE_INLAY, MOBILE_DECK_VISIBLE_INLAY_X, SCENE_LAYOUTS, type SceneRegion } from "./sceneInteractionRuntime";
import { FarmInventoryItemDetail } from "./FarmInventoryItemDetail";
import { DECOR_CATALOG } from "./decorCatalog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { formationArtwork as formationArt } from "./formationArtwork";
import type { Plot } from "../types";
import "./farmSceneInteraction.css";
import type { ScenePublicState } from "./publicCave";
import { expansionEntryAnchors, expansionEntryNames, mountainTerraceRegions, type FarmExpansionEntry, type FarmExpansionOpen } from "./farmV2ExpansionEntries";
// Percentage of hotspot height occupied by transparent pixels under each pot.
const POT_TRANSPARENT_FEET = [
  [10.182, 9.297, 8.411, 7.747, 6.862, 6.862],
  [9.518, 6.419, 6.419, 7.305, 6.198, 6.641],
  [8.633, 8.19, 7.747, 7.969, 7.526, 7.747],
  [6.198, 6.862, 6.641, 6.198, 6.641, 6.419],
  [10.404, 9.518, 10.404, 9.076, 5.313, 8.411],
  [10.846, 9.518, 9.74, 8.633, 8.633, 5.313],
] as const;
// Alpha of the actual foot at each grade (4-1.webp through 4-6.webp).
// Offsets are relative to the rendered 256×384 sprite, not the hit area.
const TIANSHU_VISIBLE_FOOT = [
  [49.8047, 92.4479], [49.8047, 91.9271], [50, 91.6667],
  [50.7813, 92.4479], [50, 92.1875], [50, 92.4479],
] as const;

export function FarmSceneInteractionLayer(props: {
  plots: Plot[];
  state: ScenePublicState;
  ownerLabel: string;
  readOnly?: boolean;
  startInCave?: boolean;
  caveReturnLabel?: string;
  activeTalismans?: FarmActiveTalismanEffects;
  caveLingyun?: CaveLingyunSnapshot | null;
  busy: boolean;
  onLandSelect?: (id: number) => void;
  pendingLandAction?: { landId: number; kind: "sow" | "harvest" | "purchaseSeeds" };
  onPlotClick?: (plot: Plot, target?: { x: number; y: number }) => void;
  onSection?: (section: string) => void;
  onFormationOpen?: (anchor: HTMLButtonElement) => void;
  onLinlangOpen?: (anchor: HTMLButtonElement) => void;
  ownCaveDecor?: {
    label: (slot: number) => string | undefined;
    artwork?: (slot: number) => {path:string;grade?:string;embeddedLabel?:true} | undefined;
    choose: (slot: number, anchor: HTMLButtonElement) => void;
    remove: (slot: number) => void;
    canRemove: (slot: number) => boolean;
    acquisition?: (slot: number) => string | undefined;
  };
  onCultivationOpen?: () => void;
  onBonusOpen?: () => void;
  bonusTargetRef?: Ref<HTMLButtonElement>;
  onFarmerOpen?: () => void;
  onPetSelect?: (petId: string) => void;
  warehouseTargetRef?: Ref<HTMLButtonElement>;
  friendsTargetRef?: Ref<HTMLButtonElement>;
  onReturnHome?: () => void;
  onRefresh?: () => unknown;
  onCaveBackChange?: (layer: { close: () => void | false } | null) => void;
  onExpansionOpen?: FarmExpansionOpen;
}) {
  const visitingCave = props.readOnly === true && props.startInCave === true;
  const [desktop, setDesktop] = useState(
      () =>
        typeof window !== "undefined" &&
        window.matchMedia("(min-width:768px)").matches,
    ),
    [interior, setInterior] = useState(props.startInCave === true),
    [caveSlot, setCaveSlot] = useState<number | null>(null),
    [lingyunOpen, setLingyunOpen] = useState(false),
    [clock, setClock] = useState(Date.now());
  const [caveDetail, setCaveDetail] = useState<{ anchor: HTMLButtonElement; slot: number } | null>(null);
  const caveTooltipId = useId();
  const caveCatalog = DECOR_CATALOG.find(item => item.id === props.state.decor.find(item => item.slot === caveDetail?.slot)?.catalogId);
  const maturityRead = useRef("");
  const caveEntry = useRef<HTMLButtonElement>(null);
  const caveExit = useRef<HTMLButtonElement>(null);
  const caveDisplayOpener = useRef<HTMLButtonElement>(null);
  const lingyunTrigger = useRef<HTMLButtonElement>(null);
  const lingyun = props.readOnly ? undefined : props.caveLingyun;
  const caveSlotName = (slot: number) => {
    if (!props.readOnly && props.ownCaveDecor) return props.ownCaveDecor.label(slot);
    const decor = props.state.decor.find(item => item.slot === slot);
    return decor ? DECOR_CATALOG.find(item => item.id === decor.catalogId)?.name ?? "已擺放陳設" : undefined;
  };
  const closeCaveDisplay = useCallback(() => {
    const opener = caveDisplayOpener.current;
    caveDisplayOpener.current = null;
    setCaveSlot(null);
    setCaveDetail(null);
    setLingyunOpen(false);
    opener?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const publish = props.onCaveBackChange;
    if (!publish || !interior || visitingCave) return;
    publish({ close: () => {
      if (caveDisplayOpener.current) {
        closeCaveDisplay();
        return false; // The cave remains under the closed display.
      }
      setInterior(false);
      return undefined;
    } });
    return () => publish(null);
  }, [props.onCaveBackChange, interior, visitingCave, closeCaveDisplay]);
  useEffect(() => {
    if (!interior) {
      caveDisplayOpener.current = null;
      setCaveDetail(null);
      setCaveSlot(null);
      setLingyunOpen(false);
      return;
    }
    caveExit.current?.focus();
    const escape = (event: KeyboardEvent) => {
      // Check before a dialog's handler can dismiss it on the same Escape.
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('dialog[open], [role="dialog"]')) {
        event.preventDefault();
        if (caveDisplayOpener.current) closeCaveDisplay();
        else if (visitingCave) props.onReturnHome?.();
        else setInterior(false);
      }
    };
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("keydown", escape, true);
      caveEntry.current?.focus({ preventScroll: true });
    };
  }, [interior, closeCaveDisplay, visitingCave, props.onReturnHome]);
  useEffect(() => {
    const q = window.matchMedia("(min-width:768px)");
    const update = () => setDesktop(q.matches);
    q.addEventListener("change", update);
    return () => q.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const plots = props.plots.map((p) =>
    p.state === "growing" &&
    p.growthEndTime !== null &&
    p.growthEndTime <= clock
      ? { ...p, state: "ready" as const }
      : p,
  );
  useEffect(() => {
    const ready = props.plots
      .filter(
        (p) =>
          p.state === "growing" &&
          p.growthEndTime !== null &&
          p.growthEndTime <= clock,
      )
      .map((p) => p.id + ":" + p.growthEndTime)
      .join(",");
    if (ready && ready !== maturityRead.current && !props.busy) {
      maturityRead.current = ready;
      props.onRefresh?.();
    }
  }, [clock, props.plots, props.busy, props.onRefresh]);
  const formationExpired =
    props.state.activeFormationExpiresAt != null &&
    props.state.activeFormationExpiresAt <= clock;
  useEffect(() => {
    if (formationExpired && !props.busy) props.onRefresh?.();
  }, [formationExpired, props.busy, props.onRefresh]);
  const activeFormation = formationExpired ? null : props.state.activeFormation;
  const exteriorFormationArt = activeFormation ? formationArt(activeFormation) : null;
  const formationStatus = activeFormation ? "激活中" : "未激活";
  const formationStatusId = useId();
  // Calibrate to the original painted 靈陣 plaque and purple platform, not the centre dais.
  const interiorFormationRegion = desktop
    ? { x: 35.5, y: 78.7, w: 29, h: 17.3 }
    : { x: 29.5, y: 73.0, w: 41, h: 17.5 };
  const layout = desktop ? SCENE_LAYOUTS.desktop : SCENE_LAYOUTS.mobile;
  const position = (r: SceneRegion) => ({
    left: r.x + "%",
    top: r.y + "%",
    width: r.w + "%",
    height: r.h + "%",
  });
  const caveSize = desktop ? { width: 1670, height: 941 } : { width: 1024, height: 1536 };
  const decorSlots = desktop
    ? [[13, 58], [13, 70], [12, 83], [85, 58], [88, 70], [87, 83]]
    : [[16, 71], [16, 81], [16, 91], [85, 71], [85, 81], [85, 91]];
  const section = (name: string) => props.onSection?.(name);
  const embedded = typeof window !== "undefined" && window.self !== window.top;
  return (
    <section
      className={"farm-v2-interaction " + (desktop ? "desktop" : "mobile") + (interior ? " cave-open" : "") + (embedded ? " embedded" : "")}
      aria-label={props.ownerLabel + "場景互動層"}
      data-layout={desktop ? "desktop" : "mobile"}
    >
      <header>
        <a href="/" className="farm-v2-platform-home">御策羅盤</a>
        <nav className="farm-v2-shared-nav" aria-label="御策羅盤共用導覽">
          <a href="/apps">天機閣</a>
          <a href="/friends">好友</a>
          <a href="/profiles">命盤</a>
          <a href="/quizzes">心理測驗</a>
          <a href="/unlocks">解鎖</a>
          <a href="/top-up">靈寶閣</a>
          <a href="/wallet">錢包</a>
          <a href="/account">帳戶</a>
          <a href="/setup">設定</a>
          <a href="https://line.me/R/oaMessage/@yuceluopan/">客服</a>
        </nav>
        <details className="farm-v2-mobile-nav"><summary>選單</summary>
          <nav aria-label="御策羅盤手機導覽">
            <a href="/apps">天機閣</a>
            <a href="/friends">好友</a>
            <a href="/profiles">命盤</a>
            <a href="/quizzes">心理測驗</a>
            <a href="/unlocks">解鎖</a>
            <a href="/top-up">靈寶閣</a>
            <a href="/wallet">錢包</a>
            <a href="/account">帳戶</a>
            <a href="/setup">設定</a>
            <a href="https://line.me/R/oaMessage/@yuceluopan/">客服</a>
          </nav>
        </details>
        {props.onReturnHome && !visitingCave && (
          <button onClick={props.onReturnHome}>返回我的福田</button>
        )}
      </header>
        {!interior && !props.readOnly && <FarmActiveTalismans clock={clock} effects={props.activeTalismans}
          art={{protection: import.meta.env.BASE_URL+"images/farm/items/farm-protection-1h.png",
            double: import.meta.env.BASE_URL+"images/farm/items/double-harvest.png"}} />}
      <div className={interior ? "farm-v2-cave-viewport" : "farm-v2-exterior-viewport"}>
      <div
        className={"farm-v2-canvas " + (interior ? "interior" : "exterior")}
        style={interior ? {
          aspectRatio: `${caveSize.width} / ${caveSize.height}`,
          width: `min(100cqw, calc(100cqh * ${caveSize.width / caveSize.height}))`,
        } : { aspectRatio: layout.aspectRatio }}
      >
        {!interior && embedded && props.readOnly && props.onReturnHome && (
          <button className="farm-v2-visit-return" type="button" onClick={props.onReturnHome}>返回我的福田</button>
        )}
        {!interior && (
          <picture>
            <source type="image/webp" srcSet={`${import.meta.env.BASE_URL ?? "/"}images/farm/farm-scene-${desktop ? "desktop" : "mobile"}.webp`} />
            <img
              className="farm-v2-scene-original"
              src={`${import.meta.env.BASE_URL ?? "/"}images/farm/farm-scene-${desktop ? "desktop" : "mobile"}.png`}
              alt="乾坤福田定版農場場景"
              width={desktop ? 1215 : 941}
              height={desktop ? 1295 : 1672}
              draggable={false}
            />
          </picture>
        )}
        {!interior && <img
          className="farm-v2-mountain-terrace"
          src={`${import.meta.env.BASE_URL ?? "/"}images/farm/mountain-terrace/${desktop ? "desktop" : "mobile"}-v2.webp`}
          style={position(mountainTerraceRegions[desktop ? "desktop" : "mobile"])}
          alt="" aria-hidden="true" decoding="async" draggable={false}
        />}
        {interior ? (
          <>
            <picture>
              <source type="image/webp" srcSet={`${import.meta.env.BASE_URL ?? "/"}images/farm/cave-scene-${desktop ? "desktop" : "mobile"}.webp`} />
              <img
              className="farm-v2-scene-original"
              src={`${import.meta.env.BASE_URL ?? "/"}images/farm/cave-scene-${desktop ? "desktop" : "mobile"}.png`}
              alt="洞府內景：中央打坐台、左右各三座展示台，後方石門與尋寶區預留位置"
              width={caveSize.width}
              height={caveSize.height}
              draggable={false}
            />
            </picture>
            <button ref={caveExit} type="button" className="farm-v2-cave-return" onClick={() => visitingCave ? props.onReturnHome?.() : setInterior(false)}>{visitingCave ? (props.caveReturnLabel??"返回我的福田") : "返回農場"}</button>
            {props.readOnly ? (
              <span className="farm-v2-cave-formation" style={position(interiorFormationRegion)} data-formation-active={Boolean(activeFormation)}>
                <span className="farm-v2-cave-formation-status">{formationStatus}</span>
              </span>
            ) : (
              <button type="button" className="farm-v2-cave-formation"
                style={position(interiorFormationRegion)} disabled={props.busy}
                aria-label="靈陣" aria-haspopup="dialog" aria-describedby={formationStatusId}
                data-formation-active={Boolean(activeFormation)}
                onClick={event => props.onFormationOpen
                  ? props.onFormationOpen(event.currentTarget)
                  : section("護陣")}>
                <span id={formationStatusId} className="farm-v2-cave-formation-status">{formationStatus}</span>
              </button>
            )}
            {lingyun !== undefined && caveSlot !== null && <>
              <FarmCaveDisplayBrowser snapshot={lingyun} selection={caveSlot} decorName={caveSlotName(caveSlot)}
                decorArt={!props.readOnly ? props.ownCaveDecor?.artwork?.(caveSlot) : undefined} busy={props.busy}
                onLinlangOpen={!props.readOnly ? props.onLinlangOpen : undefined}
                contributionRef={lingyunTrigger}
                onClose={closeCaveDisplay}
                onBrowse={delta => {
                  const count = lingyun?.slots.length ?? 0;
                  if (!count) return;
                  setCaveDetail(null);
                  setCaveSlot(slot => slot === null ? null : (slot - 1 + delta + count) % count + 1);
                }}
                onContributions={() => { setCaveDetail(null); setLingyunOpen(true); }}
                onManage={() => { setCaveDetail(null); section("洞府"); }}
                onChooseDecor={props.ownCaveDecor ? (slot, anchor) => { setCaveDetail(null); props.ownCaveDecor?.choose(slot, anchor); } : undefined}
                onRemoveDecor={props.ownCaveDecor?.canRemove(caveSlot) ? () => props.ownCaveDecor?.remove(caveSlot) : undefined}
                acquisition={props.ownCaveDecor?.acquisition?.(caveSlot)} />
              {lingyunOpen && <FarmCaveLingyunPanel
                open={lingyunOpen} onOpenChange={setLingyunOpen} snapshot={lingyun}
                onReturnFocus={() => (lingyunTrigger.current ?? caveExit.current)?.focus({ preventScroll: true })}
              />}
            </>}
            {!props.readOnly && props.ownCaveDecor && <span aria-hidden="true" className={`farm-cave-sixth-plaque ${desktop ? "is-desktop" : "is-mobile"}`}><b>限定陳設位</b></span>}
            {decorSlots.map(([x, y], i) => {
              const slot = i + 1;
              const name = caveSlotName(slot);
              const artwork = !props.readOnly && lingyun?.slots.some(s => s.slot === slot && s.unlocked)
                ? props.ownCaveDecor?.artwork?.(slot) : undefined;
              return <button key={i} type="button" className="farm-v2-decor"
                aria-label={`${!props.readOnly && props.ownCaveDecor && slot === 6 ? "限定陳設位" : `洞府陳設位 ${slot}`}：${name ?? "空位"}`}
                aria-pressed={lingyun !== undefined ? caveSlot === slot : undefined}
                aria-describedby={caveDetail?.slot === slot && caveCatalog ? caveTooltipId : undefined}
                data-cave-decor-occupied={Boolean(name) || undefined}
                onMouseEnter={event => { if (desktop && name) setCaveDetail({ anchor: event.currentTarget, slot }); }}
                onMouseLeave={() => setCaveDetail(current => current?.slot === slot ? null : current)}
                onFocus={event => {
                  if (name && event.currentTarget.matches(":focus-visible")) setCaveDetail({ anchor: event.currentTarget, slot });
                }}
                onBlur={() => setCaveDetail(current => current?.slot === slot ? null : current)}
                style={{ left: `${x}%`, top: `${y}%`, width: desktop ? "13%" : "24%", height: "9%", transform: "translate(-50%, -50%)" }}
                disabled={props.readOnly || (lingyun === undefined && props.busy)} onClick={event => {
                  setCaveDetail(null);
                  if (lingyun !== undefined) {
                    caveDisplayOpener.current = event.currentTarget;
                    setCaveSlot(slot);
                  } else section("洞府");
                }}>{artwork && <img className="farm-v2-limited-display-art" src={artwork.path} alt=""
                  width={512} height={512} loading="lazy" decoding="async" draggable={false} />}
                  {!artwork?.embeddedLabel && name}</button>;
            })}
          </>
        ) : (
          <>
            {!props.readOnly && props.onExpansionOpen &&
              (Object.keys(expansionEntryNames) as FarmExpansionEntry[]).map(entry=>{
                const {x,y,w,h}=expansionEntryAnchors[desktop?"desktop":"mobile"][entry];
                return <button type="button" key={entry} disabled={props.busy}
                  className="farm-v2-hall-entry" aria-haspopup="dialog" data-expansion-entry={entry}
                  style={{left:x+"%",top:y+"%",width:w+"%",height:h+"%"}}
                  onClick={event=>props.onExpansionOpen?.(entry,event.currentTarget)}>
                  <span>{expansionEntryNames[entry]}</span>
                </button>;
              })}
            {!props.readOnly && (
              <>
                <button ref={props.friendsTargetRef} className="farm-v2-warehouse-building"
                  type="button" aria-label="仙緣閣" title="仙緣閣"
                  style={position(layout.warehouse)} onClick={() => section("好友")}>
                  <span className="farm-v2-warehouse-name">仙緣閣</span>
                </button>
                <button ref={props.warehouseTargetRef} className="farm-v2-warehouse-annex" type="button"
                  aria-label="福田倉庫" title="福田倉庫"
                  style={position(layout.warehouseAnnex)} onClick={() => section("福田倉庫")}>
                  <span className="farm-v2-warehouse-name">福田倉庫</span>
                </button>
              </>
            )}
            {exteriorFormationArt && (
              <span className="farm-v2-formation-gate" aria-hidden="true"
                style={position(activeFormation === "FORMATION_PREMIUM_V2" ? layout.taixuPlatform : layout.formationDisplay)}>
                <img src={exteriorFormationArt} alt="" draggable={false} />
              </span>
            )}
            <button
              ref={caveEntry}
              className="farm-v2-cave"
              style={position(layout.cave)}
              onClick={() => setInterior(true)}
            >
              進入洞府
            </button>
            {!props.readOnly && props.onBonusOpen && <button type="button" ref={props.bonusTargetRef}
              className="farm-v2-field-bonus-trigger" aria-label="查看福田加成" title="查看福田加成"
              style={{left: layout.bonusCircle.x + "%", top: layout.bonusCircle.y + "%"}} onClick={props.onBonusOpen}>
              <span aria-hidden="true">加成</span>
            </button>}
            {!props.readOnly && props.onCultivationOpen && (
              <button className="farm-v2-field-bonus-trigger farm-four-cultivation-entry" type="button" aria-label="福田耕作"
                style={{left: layout.cultivationCircle.x + "%", top: layout.cultivationCircle.y + "%"}}
                onClick={props.onCultivationOpen}><span aria-hidden="true">耕作</span></button>
            )}
            {props.onFarmerOpen && !props.state.farmer?.entitled &&
              <button className="farm-four-farmer-entry" type="button" onClick={props.onFarmerOpen}>專屬農夫</button>}
            {/* One entitled farmer is a single character, not one clone per field. */}
            {props.onFarmerOpen && props.state.farmer?.entitled && plots.some(p => p.unlocked) && (
              <button type="button" className="farm-v2-farmer-single" onClick={props.onFarmerOpen} aria-label="專屬農夫・自動耕作設定">
                <img src={farmArtworkUrl("images/farm/characters/農夫-男.png")} alt="專屬農夫" draggable={false} />
                <span>專屬農夫</span>
              </button>
            )}
            {FARM_V2_LANDS.map((land, i) => {
              const p = plots.find((p) => p.id === i);
              if (!p) return null;

              const remaining = Math.max(0, (p.growthEndTime ?? clock) - clock);
              const duration = p.growthEndTime != null && p.plantedAt != null
                ? p.growthEndTime - p.plantedAt
                : p.growthHours * 3_600_000;
              const progress = duration > 0 ? 1 - remaining / duration : 0;
              const [artX, artY] = layout.plotArtCenters[i];
              const [artWidth, artHeight] = layout.plotArtSize;
              const plotBox = layout.lands[i];
              const artLeft = (artX / artWidth * 100 - plotBox.x) / plotBox.w * 100;
              const artTop = (artY / artHeight * 100 - plotBox.y) / plotBox.h * 100;
              const stage = getFarmCropStage(progress, p.state === "ready");

              return (
                <div
                  className={"farm-v2-land " + p.state}
                  data-plot-row={i < 3 ? 'back' : 'front'}
                  style={position(layout.lands[i])}
                  key={land.id}
                >
                  <button
                    aria-label={`${land.landName}，${!p.unlocked ? "未解鎖" : p.state === "ready" ? "已成熟" : p.state === "growing" ? "生長中" : "待播種"}`}
                    disabled={props.readOnly || props.busy}
                    data-farm-plot={land.id}
                    onClick={(event) => props.onPlotClick ? props.onPlotClick(p, event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined) : props.onLandSelect?.(land.id)}
                  >
                    
                    <span className="farm-v2-plot-art-center" style={{ left: artLeft + "%", top: artTop + "%" }}>
                    {p.unlocked && p.state !== "empty" && (
                      <FarmFieldCropArt landId={land.id} stage={stage} quantity={p.plantCount}
                        soil={layout.plotSoil[i]} center={layout.plotArtCenters[i]} sceneSize={layout.plotArtSize}
                        box={[plotBox.w * artWidth / 100, plotBox.h * artHeight / 100]} />
                    )}
                    </span>
                  </button>
                </div>
              );
            })}
            <div className="farm-v2-land-label-layer" aria-label="各田名稱與狀態">
              {FARM_V2_LANDS.map((land,i) => {
                const plot = plots.find(p => p.id === i);
                if (!plot) return null;
                const [artWidth, artHeight] = layout.plotArtSize;
                const [, , frontRight, frontLeft] = layout.plotSoil[i];
                // Perspective shifts the front edge sideways relative to the soil centroid.
                // Use the center at the label's own baseline; artwork and crop placement stay independent.
                const frontX = (frontRight[0] + frontLeft[0]) / 2;
                const frontY = (frontRight[1] + frontLeft[1]) / 2;
                const action = props.pendingLandAction?.landId === land.id ? props.pendingLandAction.kind : undefined;
                const status = action === "sow" ? "播種確認中…" : action === "harvest" ? "收成確認中…"
                  : plot.state === "ready" ? "成熟・" + plot.plantCount + "株"
                  : plot.state === "growing" ? "生長中・" + Math.max(0, Math.ceil(((plot.growthEndTime ?? clock) - clock) / 60_000)) + "分"
                  : "待播種";
                return <span key={land.id} className="farm-v2-land-caption" data-land-id={land.id}
                  style={{left: frontX / artWidth * 100 + "%", top: frontY / artHeight * 100 + "%"}}>
                  <strong>{land.landName}{!plot.unlocked && <span aria-hidden="true"> 🔒</span>}</strong>
                  {plot.unlocked && <span>{status}</span>}
                </span>;
              })}
            </div>
            {/* Six visible display positions flank the cave platform. Each opens synthesis. */}
            {FARM_V2_LANDS.map((land, i) => {
              const pot = props.state.pots.find(p => p.species === land.id);
              const level = pot ? ["黃", "玄", "地", "天", "仙", "神"].indexOf(pot.grade) + 1 : 0;
              const displayPosition = position(layout.pots[i]);
              // Move the entire fourth seat via the layout; keep the vine and
              // caption centered on that pedestal's visible gold inlay.
              const isTianshu = land.id === 4;
              const foot = isTianshu ? TIANSHU_VISIBLE_FOOT[level - 1] : undefined;
              const mobileFoot=level>0?MOBILE_POT_VISIBLE_FOOT[i]?.[level-1]:undefined;
              const displayStyle = !desktop ? {
                ...displayPosition,
                "--mobile-pot-label-y": `${MOBILE_DECK_LABEL_Y[i]}%`,
                "--mobile-pot-inlay-x": `${MOBILE_DECK_VISIBLE_INLAY_X}%`,
                "--mobile-pot-inlay-y": `${MOBILE_DECK_VISIBLE_INLAY}%`,
                "--mobile-pot-foot-x": (mobileFoot?.[0]??50)+"%",
                "--mobile-pot-foot-y": (mobileFoot?.[1]??90)+"%",
              } as CSSProperties : isTianshu ? {
                ...displayPosition,
                "--farm-tianshu-seat-x": desktop ? "4.7116%" : "1.7116%",
                "--farm-tianshu-seat-y": desktop ? "-1.9268%" : "-1.1772%",
              } as CSSProperties : displayPosition;
              return <button key={land.id} className={"farm-v2-platform-pot" + (i === 5 ? " farm-v2-platform-pot-front" : land.id === 4 ? " farm-v2-platform-pot-tianshu" : "")}
                style={displayStyle} data-pedestal-species={land.id}
                aria-label={`${land.cropName}展示位，${pot ? pot.grade + "階盆栽" : "空位"}，開啟盆栽合成`}
                title={`${land.cropName} · ${pot ? pot.grade + "階" : "空位"}`}
                disabled={props.busy || props.readOnly}
                onClick={() => section("盆栽")}>
                <span className="farm-v2-approved-pedestal" style={{ backgroundImage: `url("${import.meta.env.BASE_URL ?? "/"}images/farm/flower-pedestal.png")` }} aria-hidden="true" />
                {pot && level > 0 && <img src={`${import.meta.env.BASE_URL ?? "/"}images/plants/${land.id}-${level}.webp`} alt=""
                  style={{
                    "--farm-pot-transparent-foot": `${POT_TRANSPARENT_FEET[land.id - 1]?.[level - 1] ?? 10}%`,
                    ...(foot ? { "--farm-tianshu-foot-x": `${foot[0]}%`, "--farm-tianshu-foot-y": `${foot[1]}%` } : {}),
                  } as CSSProperties} />}
                {pot && <small>{land.cropName}</small>}
              </button>;
            })}
            <button className="farm-v2-pot-entry" aria-label="盆栽合成" style={position(layout.potEntry)}
              disabled={props.busy || props.readOnly} onClick={() => section("盆栽")}>
              <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/pot-synthesis-sign.webp`} alt="" draggable={false}/>
            </button>
            {["尋星犬", "辟邪狻猊", "噬時諦聽", "乾坤麒麟"].map((pet, i) => {
              const active =
                props.state.pets?.activePetId === pet &&
                (props.state.pets.activeUntil ?? 0) > clock;
              const owned = props.state.pets?.owned.includes(pet) ?? false;

              return (
                <div className={"farm-v2-pet" + (active ? " active" : "")}
                  data-pet-position={i + 1} data-owned={owned} key={pet} style={position(layout.pets[i])}>
                  {owned && active && <span className="farm-v2-pet-guard-halo" aria-hidden="true" />}
                  <button type="button"
                    className={owned ? "farm-v2-pet-character" : "farm-v2-pet-platform-target"}
                    aria-label={owned ? pet : `${pet}空平台・未取得`}
                    disabled={props.readOnly || props.busy}
                    onClick={() => props.onPetSelect ? props.onPetSelect(pet) : section("靈寵")}>
                    {owned && <span role="img" aria-label={pet}>
                      <img src={farmArtworkUrl(`images/farm/four-approved/${pet}.webp`)} alt="" draggable={false} />
                    </span>}
                  </button>
                  <span className="farm-v2-hotspot-label" aria-hidden="true">
                    {pet}
                  </span>
                </div>
              );
            })}
          </>
        )}
      </div>
      {interior && caveDetail && caveCatalog && <FarmInventoryItemDetail
        id={caveTooltipId} anchor={caveDetail.anchor} touch={false} decorative
        item={{ id: caveCatalog.id, name: caveCatalog.name, category: "洞府陳設", quantity: 1,
          description: `已展示在第 ${caveDetail.slot} 個陳設位。` }} />}
      </div>
    </section>
  );
}
