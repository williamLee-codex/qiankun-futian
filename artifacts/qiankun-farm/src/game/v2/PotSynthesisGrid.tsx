import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { FARM_V2_LANDS, type FarmLandId } from "./canonicalLandData";
import { POT_GRADES, POT_GRADE_COSTS, POT_FIRST_UNLOCK_REWARDS, baseCropCountForYellow, sourcePotCountForUpgrade } from "./potRuntime";
import { workshopState, planWorkshopMutation, type WorkshopCommand, type WorkshopWarehouse } from "./workshopRuntime";
import "./potSynthesisGrid.css";
import { POT_ARTWORK_BOUNDS } from "./potArtworkBounds";
import type { FarmChaosCrystalCycle, SynthesisMaterialShortage } from "./farmV2ApiClient";
import { potAbilityForGrade, type PotAbility } from "./potAbilityMatrix";
import { planterUpgradeForGrade, planterUpgradeRules, type PlanterUpgradeItem } from "./planterUpgradeRules";
import type { FarmCharmInventory } from "./treasureBagInventory";
import { potDisplayBonus } from "./potDisplayRuntime";
import { getExchangeRate, getSynthesisMaterials } from "./canonicalEconomyData";

type Selection = { species: FarmLandId; level: number };
const gradeColors = ["#b7e3b0", "#d5c36a", "#70b9ef", "#c19bef", "#efcd73", "#f08d8d", "#dfc5ff"];
const imageFor = (s: Selection) => `${import.meta.env.BASE_URL ?? "/"}images/plants/${s.species}-${s.level}.webp`;

function abilityTitle(ability: PotAbility): string {
  switch (ability.kind) {
    case "growth": return `第 ${ability.fields[0]}～${ability.fields[ability.fields.length - 1]} 田生長速度`;
    case "yield": return `第 ${ability.fields[0]}～${ability.fields[ability.fields.length - 1]} 田產量`;
    case "friends": return "好友上限";
    case "chaos": return "混沌種子與隨機地級盆栽符";
  }
}

function abilityValue(ability: PotAbility): string {
  switch (ability.kind) {
    case "growth":
    case "yield": return `+${ability.percent}%`;
    case "friends": return `+${ability.slots}`;
    case "chaos": return `種子 ${ability.chaosSeeds} 顆、盆栽符 ${ability.earthVouchers} 張`;
  }
}

export function PotSynthesisGrid(props: {
  warehouse: WorkshopWarehouse;
  busy: boolean;
  readWallet: () => Promise<{ coins: number }>;
  transact: (command: WorkshopCommand, onShortage?: (shortages: SynthesisMaterialShortage[]) => void) => Promise<boolean>;
  refreshFarm?: () => Promise<boolean>;
  chaosCrystalCycle?: FarmChaosCrystalCycle | null;
  upgrade?: {
    initialItem?: PlanterUpgradeItem;
    inventory?: FarmCharmInventory | null;
    submit: (item: PlanterUpgradeItem, potId: string) => Promise<void>;
  };
}) {
  const [selected, setSelected] = useState<Selection>(() => {
    const entry = props.upgrade?.initialItem;
    if (!entry) return { species:1, level:1 };
    const from = planterUpgradeRules[entry].from;
    const owned = workshopState(props.warehouse).pots.find(pot => pot.grade.replace("黄","黃") === from &&
      FARM_V2_LANDS.some(land => land.id === pot.species));
    return { species:owned?.species ?? 1, level:POT_GRADES.indexOf(from)+1 };
  });
  const upgradeSelectionId = useId();
  const [selectedUpgradePot, setSelectedUpgradePot] = useState("");
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState("");
  const [coins, setCoins] = useState<number | null>(null);
  const [walletError, setWalletError] = useState(false);
  const [stage, setStage] = useState<"recipe" | "working" | "success" | "failed">("recipe");
  const [shortages, setShortages] = useState<SynthesisMaterialShortage[]>([]);
  const inFlight = useRef(false);
  const [placementStatus, setPlacementStatus] = useState("");
  const [placementPending, setPlacementPending] = useState(false);
  const state = workshopState(props.warehouse);
  const heldMaterial = (name: SynthesisMaterialShortage["name"]) => shortages.find(item => item.name === name)?.held ?? state.materials[name];
  const inventoryAvailable = props.warehouse.workshop !== undefined;
  const land = FARM_V2_LANDS[selected.species - 1];
  const grade = POT_GRADES[Math.max(0, selected.level - 1)];
  const upgradeItem = selected.level ? planterUpgradeForGrade(grade) : undefined;
  const ownedUpgradePots = upgradeItem ? state.pots.filter(pot =>
    pot.species === selected.species && pot.grade.replace("黄","黃") === grade) : [];
  const upgradePot = ownedUpgradePots.length === 1 ? ownedUpgradePots[0]
    : ownedUpgradePots.find(pot => pot.id === selectedUpgradePot);
  const upgradeRule = upgradeItem ? planterUpgradeRules[upgradeItem] : undefined;
  const rawUpgradeCount = upgradeItem ? props.upgrade?.inventory?.[upgradeItem] : undefined;
  const upgradeCount = props.upgrade?.inventory == null ? null
    : typeof rawUpgradeCount === "number" && Number.isSafeInteger(rawUpgradeCount) && rawUpgradeCount >= 0 ? rawUpgradeCount : 0;
  const upgradeOpen = props.upgrade?.inventory?.planterUpgradeUsable === true;
  const command = { kind: "synthesize", species: selected.species, grade, useDisplayed: false } as const;
  const { material, quantity: materialCost } = getSynthesisMaterials(Math.max(0, selected.level - 1));
  const sourceGrade = selected.level > 1 ? POT_GRADES[selected.level - 2] : undefined;
  const required = sourceGrade ? sourcePotCountForUpgrade(selected.species, sourceGrade) : baseCropCountForYellow(selected.species);
  const currentDisplayed = state.pots.find(p => p.species === selected.species && p.displayed);
  const displayedSource = sourceGrade !== undefined && currentDisplayed?.grade === sourceGrade;
  const storedSources = state.pots.filter(p => p.species === selected.species && p.grade === sourceGrade && !p.displayed).length;
  const selectedOwnedPot = selected.level > 0 ? state.pots.find(p => p.species === selected.species && p.grade === grade && p.displayed) ?? state.pots.find(p => p.species === selected.species && p.grade === grade && !p.displayed) : undefined;
  const selectedPotCount = state.pots.filter(p => p.species === selected.species && p.grade === grade).length;
  const nextGrade = POT_GRADES[selected.level];
  const available = selected.level === 1 ? props.warehouse.crops[selected.species] : storedSources + (displayedSource ? 1 : 0);
  const autoConsumesDisplayed = displayedSource && storedSources < required && available >= required;
  const cost = POT_GRADE_COSTS[grade].coins;
  const exchange = getExchangeRate(selected.species);
  const yellowReady = props.warehouse.crops[selected.species] >= required && heldMaterial(material) >= materialCost && coins !== null && coins >= cost;
  const bonus = potDisplayBonus(selected.species, grade);
  const ability = potAbilityForGrade(selected.species, grade);
  const currentAbility = currentDisplayed ? potAbilityForGrade(selected.species, currentDisplayed.grade) : undefined;
  const crystal = selected.species === 6 && props.chaosCrystalCycle;
  const hours = crystal ? Math.ceil(crystal.remainingActiveMs / 3_600_000) : 0;
  const delivery = crystal && (crystal.mailDelivery === "paused" ? "寄信暫停，已寄可領"
    : crystal.status === "recovery_required" || crystal.mailDelivery === "delayed" ? "寄信待重試，獎勵保留"
    : crystal.mailDelivery === "active" ? "累計展示 720 小時，站內信發放" : "寄信狀態未確認");
  const recipeRef = useRef<HTMLElement>(null);
  const overviewRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const [artHeight, setArtHeight] = useState<number>();
  const [artX, artY, artW, artH] = POT_ARTWORK_BOUNDS[selected.species - 1][selected.level];
  const artRatio = artW / artH;
  useLayoutEffect(() => {
    const recipe = recipeRef.current;
    const overview = overviewRef.current;
    const summary = summaryRef.current;
    const details = detailsRef.current;
    if (!recipe || !overview || !summary || !details || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const room = overview.clientWidth;
      if (!room) return;
      const css = getComputedStyle(recipe);
      const px = (value: string) => Number.parseFloat(value) || 0;
      const frameSpace = px(css.paddingBlockStart) + px(css.paddingBlockEnd) +
        px(css.borderBlockStartWidth) + px(css.borderBlockEndWidth) + px(css.rowGap);
      const minBriefWidth = Math.min(154, room * .53);
      const availableArtHeight = (room - minBriefWidth - px(getComputedStyle(overview).columnGap)) / artRatio;
      // The visible art is at least as tall as the text below plus the frame,
      // instead of leaving an empty, equal-width half on the right.
      const neededHeight = Math.max(summary.scrollHeight, details.scrollHeight + frameSpace + 10);
      const height = Math.round(Math.min(neededHeight, availableArtHeight));
      if (height > 0) setArtHeight(previous => previous === height ? previous : height);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(overview);
    observer.observe(summary);
    observer.observe(details);
    fit();
    return () => observer.disconnect();
  }, [artRatio]);
  const artStyle = {
    "--pot-art-ratio": artRatio,
    "--pot-art-ink-scale": artH / (artH - 4),
    "--pot-visible-height": artHeight === undefined ? undefined : artHeight + "px",
    "--pot-source-width": (256 / artW * 100) + "%",
    "--pot-source-height": (384 / artH * 100) + "%",
    "--pot-source-left": (-artX / artW * 100) + "%",
    "--pot-source-top": (-artY / artH * 100) + "%",
  } as CSSProperties;
  const materialCount = selected.level === 0 ? props.warehouse.crops[selected.species] : available;
  const discovered = state.potGallery[`${selected.species}:${grade}`] !== undefined;
  let recipeValid = selected.level > 0;
  if (recipeValid) {
    try { planWorkshopMutation(props.warehouse, command, "preview-only", Date.now()); }
    catch { recipeValid = false; }
  }
  const ready = inventoryAvailable && recipeValid && coins !== null && coins >= cost && !props.busy && !upgradeBusy && stage === "recipe" && !shortages.length;
  async function reloadWallet() {
    setCoins(null); setWalletError(false);
    try { const wallet = await props.readWallet(); if (!Number.isSafeInteger(wallet.coins) || wallet.coins < 0) throw Error(); setCoins(wallet.coins); }
    catch { setWalletError(true); }
  }
  useEffect(() => { let active = true; props.readWallet().then(w => { if (!Number.isSafeInteger(w.coins) || w.coins < 0) throw Error("INVALID_WALLET"); if (active) setCoins(w.coins); }).catch(() => { if (active) setWalletError(true); }); return () => { active = false; }; }, [props.readWallet]);
  function select(s: Selection) {
    if (inFlight.current) return;
    setSelected(s); setSelectedUpgradePot(""); setUpgradeNotice("");
    if (stage !== "failed") setStage("recipe");
  }
  async function useUpgradeCharm() {
    if (!props.upgrade || !upgradeItem || !upgradeRule || !upgradePot || !upgradeCount ||
        !upgradeOpen || props.busy || stage === "failed" || inFlight.current) return;
    inFlight.current = true;
    setUpgradeBusy(true);
    setUpgradeNotice("");
    try {
      await props.upgrade.submit(upgradeItem,upgradePot.id);
      setSelected({...selected,level:POT_GRADES.indexOf(upgradeRule.to)+1});
      setSelectedUpgradePot(""); setStage("recipe");
      setUpgradeNotice(`${land.cropName}已升為${upgradeRule.to}級。`);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setUpgradeNotice(code === "FARM_TALISMAN_NO_STOCK" ? "這個品階的升級符已用完，請更新庫存。"
        : code === "FARM_MYSTIC_POT_NOT_ELIGIBLE" ? "這盆已不符合升級條件，請更新庫存後再選。"
        : code === "FARM_MYSTIC_POT_UPGRADE_NOT_OPEN" ? "升級服務暫未開放，持有數量保留。"
        : "升級結果尚未確認。請先重新讀取農田及寶囊；同一盆栽重試不重複扣符。");
    } finally {
      inFlight.current = false;
      setUpgradeBusy(false);
    }
  }
  async function changePlacement(pot: ReturnType<typeof workshopState>["pots"][number]) {
    if (props.busy || inFlight.current || stage === "working" || stage === "failed" || shortages.length) return;
    inFlight.current = true;
    setPlacementPending(true);
    setPlacementStatus("正在確認盆栽擺放狀態…");
    try {
      const ok = await props.transact(pot.displayed
        ? { kind: "removePot", species: pot.species }
        : { kind: "displayPot", potId: pot.id });
      setPlacementStatus(ok ? "操作已確認，請以更新後的盆栽狀態為準。" : "操作未確認，請重新讀取農田並查核，勿重複送出。");
      if (!ok) setStage("failed");
    } catch {
      setPlacementStatus("操作結果不明，請重新讀取農田並查核，勿重複送出。");
      setStage("failed");
    } finally {
      inFlight.current = false;
      setPlacementPending(false);
    }
  }
  async function synthesize() {
    if (!ready || inFlight.current) return;
    inFlight.current = true; setStage("working");
    try {
      let shortage: SynthesisMaterialShortage[] | undefined;
      const ok = await props.transact(command, items => { shortage = items; });
      if (shortage?.length) { setShortages(shortage); setStage("recipe"); }
      else setStage(ok ? "success" : "failed");
      if (ok) await reloadWallet();
    }
    catch { setStage("failed"); }
    finally { inFlight.current = false; }
  }
  async function refreshAfterShortage() {
    if (!props.refreshFarm || props.busy || inFlight.current) return;
    inFlight.current = true;
    try {
      if (await props.refreshFarm()) {
        await reloadWallet();
        setShortages([]);
      }
    } finally { inFlight.current = false; }
  }
  return <section className="pot-synthesis" data-crystal-clock={crystal ? "visible" : undefined} aria-label="42 格靈植與盆栽合成">
    {!inventoryAvailable && <p role="alert">伺服器尚未提供盆栽及合成材料庫存，已停止合成與擺放操作，請重新讀取農田。</p>}
    <header><h3>靈植合成圖鑑</h3><p>六種靈植 · 六階盆栽</p></header>
    <div className="pot-synthesis-layout">
      <div className="pot-grid-scroll">
        <div className="pot-grid-heading-row">
          <span aria-hidden="true"/>{FARM_V2_LANDS.map(l => <strong className="pot-grid-heading" key={l.id}>{l.cropName}</strong>)}
        </div>
        <div className="pot-grid" aria-label="六物種七階總覽">
        {Array.from({ length: 7 }, (_, level) => [<strong className="pot-grade-heading" key={`grade-${level}`}>{level === 0 ? "靈植" : POT_GRADES[level - 1] + "階"}</strong>, ...FARM_V2_LANDS.map(l => {
          const s = { species: l.id, level }; const g = POT_GRADES[level - 1];
          const pots = level === 0 ? [] : state.pots.filter(p => p.species === l.id && p.grade === g);
          const count = level === 0 ? props.warehouse.crops[l.id] : pots.length;
          const onDisplay = pots.some(p => p.displayed);
          const active = selected.species === l.id && selected.level === level;
          return <button type="button" key={`${l.id}-${level}`} className={`pot-grid-cell${active ? " selected" : ""}${onDisplay ? " pot-grid-cell-displayed" : ""}`} style={{ borderColor: gradeColors[level] }} aria-pressed={active} aria-label={`${l.cropName} ${level === 0 ? "靈植" : g + "階盆栽"}，持有 ${count}${onDisplay ? "，展示中" : ""}`} disabled={stage === "working" || props.busy || placementPending || upgradeBusy || shortages.length > 0} onClick={() => select(s)}>
            <img src={imageFor(s)} alt="" width="128" height="192" loading="eager"/><small>{count}</small>
            {onDisplay && <span className="pot-grid-display-badge" aria-hidden="true">展示中</span>}
          </button>;
        })]).flat()}
      </div></div>
      <div className="pot-recipe-column">
        <aside ref={recipeRef} className="pot-recipe" aria-label="選中配方">
          <div ref={overviewRef} className="pot-recipe-overview">
            <div ref={summaryRef} className="pot-recipe-summary" role="group" aria-label="盆栽簡介">
              <h4>{land.cropName} <span aria-hidden="true">・</span> <span>{selected.level ? grade + "階盆栽" : "靈植"}</span></h4>
              <p>{selected.level === 0
                ? `持有 ${props.warehouse.crops[selected.species]} 株靈植`
                : inventoryAvailable ? `持有 ${selectedPotCount} 盆` : "持有數量未確認"}
                {selectedOwnedPot && <small> ・ {selectedOwnedPot.displayed ? "展示中" : "未展示"}</small>}</p>
              {selected.level === 0
                ? <p>{land.landName} ・ 生長 {land.growthHours} 小時 ・ 容量 {land.capacity} 株</p>
                : <>
                  <p>首次取得圖鑑獎勵：{POT_FIRST_UNLOCK_REWARDS[grade]} 金幣{discovered && "（已解鎖）"}</p>
                </>}
              <h5 className="pot-material-title"><span>{selected.level === 0 ? "黃階合成材料" : "合成所需材料"}</span><span>{sourceGrade ? "可用 ／ 需求" : "持有 ／ 需求"}</span></h5>
              <ul className="pot-requirements" aria-label="合成所需材料">
                <li className={materialCount < required ? "missing" : "enough"}><span>{sourceGrade ? sourceGrade + "階同種盆栽" : "同種靈植"}</span><b>{materialCount} / {required}</b></li>
                <li className={heldMaterial(material) < materialCost ? "missing" : "enough"}><span>{material}</span><b>{heldMaterial(material)} / {materialCost}</b></li>
                <li className={coins !== null && coins >= cost ? "enough" : "missing"}><span>金幣</span><b>{coins ?? "確認中"} / {cost}</b></li>
              </ul>
            </div>
            <div className="pot-recipe-art" role="group" style={artStyle} aria-label="所選盆栽原圖">
              <img className="pot-result-image" src={imageFor(selected)} alt={`${land.cropName}${selected.level ? grade + "階盆栽" : "靈植"}`} width="128" height="192"/>
            </div>
          </div>
          <div ref={detailsRef} className="pot-recipe-details" role="group" aria-label="詳細說明與合成">
            {selected.level === 0 ? <>
              <div className="pot-effects">
                <strong>來源與用途</strong>
                <p>可合成盆栽，或以 {exchange.cropQuantity} 株兌換 {exchange.rewardQuantity} {exchange.currency === "coins" ? "金幣" : "水晶"}</p>
              </div>
              <p role="status">{yellowReady ? "材料與金幣已足夠" : "材料或金幣尚未備齊"}</p>
              <div className="pot-recipe-actions">
                <button type="button" className="pot-craft-button" onClick={() => select({ ...selected, level: 1 })}>查看黃階合成配方</button>
              </div>
            </> : <>
              <section className="pot-effects pot-ability-compare" data-ability={ability.kind} aria-label="盆栽作用">
                <h5 className="pot-ability-heading">展示功效：{abilityTitle(ability)}</h5>
                <div className="pot-ability-sides">
                  <div className="pot-ability-side" role="group" aria-label="目前展示">
                    <span>目前展示</span>
                    <strong>{currentDisplayed ? currentDisplayed.grade + "階" : "尚未展示"}</strong>
                    <b>{currentAbility ? abilityValue(currentAbility) : "無功效"}</b>
                    <strong>靈韻 +{currentDisplayed ? potDisplayBonus(selected.species, currentDisplayed.grade) : 0}</strong>
                  </div>
                  <div className="pot-ability-side" role="group" aria-label="合成後品階">
                    <span>{autoConsumesDisplayed ? "合成後接替展示" : "合成品（未展示）"}</span>
                    <strong>{grade}階</strong>
                    <b>{abilityValue(ability)}</b>
                    <strong>靈韻 +{bonus}</strong>
                  </div>
                </div>
                {ability.kind === "chaos" && <small>{props.chaosCrystalCycle === null ? "寄信狀態未確認"
                  : delivery || `累計展示 ${ability.displayedHours} 小時，站內信發放`}</small>}
                {crystal && <p className="pot-ability-ranks">
                  {crystal.displayedGrade ? `${crystal.displayedGrade}階展示・${hours ? `剩 ${hours} 小時` : "未滿 1 小時"}` : "未展示，計時暫停"}
                </p>}
                <p className="pot-source-display-note">{autoConsumesDisplayed
                  ? "合成後將自動替換展示中的盆栽。"
                  : "合成品入庫，原展示功效維持不變。"}</p>
              </section>
              {props.upgrade && upgradeRule && <section className="pot-charm-upgrade" aria-label="在合成介面使用升級符">
                <div className="pot-charm-row">
                  <strong>{upgradeCount === null ? "升級符數量確認中" : `升級符 ${upgradeCount} 張`}</strong>
                  <small>{upgradeRule.from}級 → {upgradeRule.to}級</small>
                </div>
                {upgradeCount !== null && upgradeCount > 0 && (!upgradeOpen
                  ? <small>升級服務暫未開放，已領取的符保留。</small>
                  : !ownedUpgradePots.length ? <small>尚未持有這種{grade}級盆栽。</small>
                  : <>
                    {ownedUpgradePots.length > 1 && <select id={upgradeSelectionId} aria-label="指定要升級的盆栽"
                      value={selectedUpgradePot} disabled={upgradeBusy || props.busy}
                      onChange={event=>setSelectedUpgradePot(event.target.value)}>
                      <option value="">指定要升級的盆栽</option>
                      {ownedUpgradePots.map((pot,i)=><option key={pot.id} value={pot.id}>
                        {pot.displayed ? "展示中" : "未展示"} ・ 第 {i+1} 盆
                      </option>)}
                    </select>}
                    <button type="button" disabled={!upgradePot || upgradeBusy || props.busy || stage==="working" || stage==="failed" || placementPending || shortages.length>0}
                      aria-label={`使用${upgradeRule.name}：將這一盆${upgradeRule.from}升為${upgradeRule.to}`}
                      onClick={() => void useUpgradeCharm()}>{upgradeBusy ? "確認升級中…" : `使用升級符：剩餘 ${upgradeCount} 張`}</button>
                  </>)}
              </section>}
              {placementStatus && <p role="status" aria-live="polite">{placementStatus}</p>}
              {!shortages.length && <p className={upgradeNotice ? "pot-charm-notice" : undefined} role="status" aria-live="polite">{upgradeNotice || (stage === "working" ? "正在確認合成…" : stage === "success" ? "合成成功，庫存與展示依最新農田資料更新。" : stage === "failed" ? "尚未確認合成結果，請重新讀取農田，勿重複送出。" : ready ? "材料與金幣已足夠，可合成" : "暫不可合成，請補齊所需材料或金幣")}</p>}
              {shortages.length > 0 && <div role="alert">
                <p>材料不足，合成未執行。請更新盤點後，再查看庫存。</p>
                <ul>{shortages.map(item => <li key={item.name}>{item.name}：需求 {item.required}、持有 {item.held}、缺少 {item.missing}</li>)}</ul>
                {props.refreshFarm && <button type="button" disabled={props.busy} onClick={() => void refreshAfterShortage()}>更新合成材料</button>}
              </div>}
              {walletError && <button type="button" onClick={() => void reloadWallet()}>金幣讀取失敗，重新確認</button>}
              <div className="pot-recipe-actions">
                {selectedOwnedPot && <div className="pot-placement-action">
                  <button type="button" disabled={!selectedOwnedPot || !inventoryAvailable || props.busy || placementPending || stage === "working" || stage === "failed" || shortages.length > 0} onClick={() => selectedOwnedPot && void changePlacement(selectedOwnedPot)}>
                    {placementPending ? "處理中…" : selectedOwnedPot?.displayed ? "取下盆栽" : "展示盆栽"}
                  </button>
                  {nextGrade && <button type="button" disabled={props.busy || placementPending || stage === "working" || stage === "failed" || shortages.length > 0}
                    onClick={() => select({ ...selected, level: selected.level + 1 })} aria-label={`查看${nextGrade}階合成配方`}>
                      <span className="pot-next-full">查看{nextGrade}階合成配方</span>
                      <span className="pot-next-short" aria-hidden="true">{nextGrade}階配方</span>
                    </button>}
                </div>}
                <button type="button" className="pot-craft-button" disabled={!ready} onClick={() => void synthesize()}>{stage === "working" ? "合成中…" : `合成${grade}階盆栽`}</button>
              </div>
            </>}
          </div>
        </aside>
      </div>
    </div>
  </section>;
}
