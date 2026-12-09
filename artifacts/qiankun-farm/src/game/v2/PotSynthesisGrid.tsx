import { useEffect, useRef, useState } from "react";
import { FARM_V2_LANDS, type FarmLandId } from "./canonicalLandData";
import { POT_GRADES, POT_GRADE_COSTS, POT_FIRST_UNLOCK_REWARDS, baseCropCountForYellow, sourcePotCountForUpgrade } from "./potRuntime";
import { workshopState, planWorkshopMutation, type WorkshopCommand, type WorkshopWarehouse } from "./workshopRuntime";
import "./potSynthesisGrid.css";
import { nextPotAbilityForGrade, potAbilityForGrade, type PotAbility } from "./potAbilityMatrix";
import type { PotGrade } from "./potRuntime";
import type { SynthesisMaterialShortage } from "./farmV2ApiClient";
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
    case "chaos": return "混沌種子／隨機地級盆栽符";
  }
}

function abilityValue(ability: PotAbility): string {
  switch (ability.kind) {
    case "growth":
    case "yield": return `+${ability.percent}%`;
    case "friends": return `+${ability.slots}`;
    case "chaos": return `${ability.chaosSeeds}／${ability.earthVouchers}`;
  }
}

function labeledRank(role: "本階" | "下一階", grade: PotGrade, ability: PotAbility): string {
  const value = ability.kind === "chaos"
    ? `混沌種子 ${ability.chaosSeeds} 顆、隨機地級盆栽符 ${ability.earthVouchers} 張`
    : `${abilityTitle(ability)} ${abilityValue(ability)}`;
  return `${role} ${grade}階：${value}`;
}

export function PotSynthesisGrid(props: {
  warehouse: WorkshopWarehouse;
  busy: boolean;
  readWallet: () => Promise<{ coins: number }>;
  transact: (command: WorkshopCommand, onShortage?: (shortages: SynthesisMaterialShortage[]) => void) => Promise<boolean>;
  refreshFarm?: () => Promise<boolean>;
  enabledPotAbilities?: readonly FarmLandId[];
  chaosCrystalCycle?: import("./farmV2ApiClient").FarmChaosCrystalCycle | null;
}) {
  const [selected, setSelected] = useState<Selection>({ species: 1, level: 1 });
  const [useDisplayed, setUseDisplayed] = useState(false);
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
  const command = { kind: "synthesize", species: selected.species, grade, useDisplayed } as const;
  const { material, quantity: materialCost } = getSynthesisMaterials(Math.max(0, selected.level - 1));
  const sourceGrade = selected.level > 1 ? POT_GRADES[selected.level - 2] : undefined;
  const required = sourceGrade ? sourcePotCountForUpgrade(selected.species, sourceGrade) : baseCropCountForYellow(selected.species);
  const displayed = state.pots.find(p => p.species === selected.species && p.displayed && p.grade === sourceGrade);
  const selectedOwnedPot = selected.level > 0 ? state.pots.find(p => p.species === selected.species && p.grade === grade && p.displayed) ?? state.pots.find(p => p.species === selected.species && p.grade === grade && !p.displayed) : undefined;
  const available = selected.level === 1 ? props.warehouse.crops[selected.species] : state.pots.filter(p => p.species === selected.species && p.grade === sourceGrade && !p.displayed).length + (useDisplayed && displayed ? 1 : 0);
  const cost = POT_GRADE_COSTS[grade].coins;
  const exchange = getExchangeRate(selected.species);
  const yellowReady = props.warehouse.crops[selected.species] >= required && heldMaterial(material) >= materialCost && coins !== null && coins >= cost;
  const caveLingyunBonus = potDisplayBonus(selected.species, grade);
  const ability = potAbilityForGrade(selected.species, grade);
  const nextAbility = nextPotAbilityForGrade(selected.species, grade);
  const cycle = selected.species === 6 && (props.chaosCrystalCycle?.status === "ready" || props.chaosCrystalCycle?.status === "recovery_required") ? props.chaosCrystalCycle : null;
  const abilityEnabled = cycle !== null || (props.enabledPotAbilities?.includes(selected.species) ?? false);
  const chaosTimeLabel = cycle ? (cycle.displayedGrade ? "剩 " : "暫停・") + Math.ceil(cycle.remainingActiveMs / 3600000) + " 小時" : null;
  const chaosInline = cycle?.cycleRewards && chaosTimeLabel ? chaosTimeLabel + "・種 " + cycle.cycleRewards.chaosSeeds + "／券 " + cycle.cycleRewards.earthPotVouchers : chaosTimeLabel;
  const chaosRewardLabel = cycle?.cycleRewards ? "本期 " + cycle.displayedGrade + "級：混沌種子 " + cycle.cycleRewards.chaosSeeds + " 顆、隨機地級盆栽符 " + cycle.cycleRewards.earthPotVouchers + " 張" : undefined;
  const discovered = state.potGallery[`${selected.species}:${grade}`] !== undefined;
  let recipeValid = selected.level > 0;
  if (recipeValid) {
    try { planWorkshopMutation(props.warehouse, command, "preview-only", Date.now()); }
    catch { recipeValid = false; }
  }
  const ready = inventoryAvailable && recipeValid && coins !== null && coins >= cost && !props.busy && stage === "recipe" && !shortages.length;
  async function reloadWallet() {
    setCoins(null); setWalletError(false);
    try { const wallet = await props.readWallet(); if (!Number.isSafeInteger(wallet.coins) || wallet.coins < 0) throw Error(); setCoins(wallet.coins); }
    catch { setWalletError(true); }
  }
  useEffect(() => { let active = true; props.readWallet().then(w => { if (!Number.isSafeInteger(w.coins) || w.coins < 0) throw Error("INVALID_WALLET"); if (active) setCoins(w.coins); }).catch(() => { if (active) setWalletError(true); }); return () => { active = false; }; }, [props.readWallet]);
  function select(s: Selection) { if (inFlight.current) return; setSelected(s); setUseDisplayed(false); if (stage !== "failed") setStage("recipe"); }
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
  return <section className="pot-synthesis" aria-label="42 格靈植與盆栽合成">
    {!inventoryAvailable && <p role="alert">伺服器尚未提供盆栽及合成材料庫存，已停止合成與擺放操作，請重新讀取農田。</p>}
    <header><h3>靈植合成圖鑑</h3><p>六種靈植 · 六階盆栽</p></header>
    <div className="pot-synthesis-layout">
      <div className="pot-grid-scroll"><div className="pot-grid" aria-label="六物種七階總覽">
        <span aria-hidden="true"/>{FARM_V2_LANDS.map(l => <strong className="pot-grid-heading" key={l.id}>{l.cropName}</strong>)}
        {Array.from({ length: 7 }, (_, level) => [<strong className="pot-grade-heading" key={`grade-${level}`}>{level === 0 ? "靈植" : POT_GRADES[level - 1] + "階"}</strong>, ...FARM_V2_LANDS.map(l => {
          const s = { species: l.id, level }; const g = POT_GRADES[level - 1];
          const count = level === 0 ? props.warehouse.crops[l.id] : state.pots.filter(p => p.species === l.id && p.grade === g).length;
          const active = selected.species === l.id && selected.level === level;
          return <button type="button" key={`${l.id}-${level}`} className={`pot-grid-cell${active ? " selected" : ""}`} style={{ borderColor: gradeColors[level] }} aria-pressed={active} aria-label={`${l.cropName} ${level === 0 ? "靈植" : g + "階盆栽"}，持有 ${count}`} disabled={stage === "working" || props.busy || placementPending || shortages.length > 0} onClick={() => select(s)}>
            <img src={imageFor(s)} alt="" width="128" height="192" loading="eager"/><small>{count}</small>
          </button>;
        })]).flat()}
      </div></div>
      <div className="pot-recipe-column">
        <aside className="pot-recipe" aria-label="選中配方">
          <h4>{land.cropName} ・ {selected.level ? grade + "階盆栽" : "靈植"}</h4>
          <img className="pot-result-image" src={imageFor(selected)} alt={`${land.cropName}${selected.level ? grade + "階盆栽" : "靈植"}`} width="128" height="192"/>
          {selected.level === 0 ? <>
            <div className="pot-effects">
              <strong>來源與用途</strong>
              <p>持有 {props.warehouse.crops[selected.species]} 株靈植</p>
              <p>{land.landName} ・ 生長 {land.growthHours} 小時 ・ 容量 {land.capacity} 株</p>
              <p>可合成盆栽，或以 {exchange.cropQuantity} 株兌換 {exchange.rewardQuantity} {exchange.currency === "coins" ? "金幣" : "水晶"}</p>
            </div>
            <h5 className="pot-material-title"><span>合成黃階盆栽所需</span><span>持有 ／ 需求</span></h5>
            <ul className="pot-requirements" aria-label="合成所需材料">
              <li className={props.warehouse.crops[selected.species] >= required ? "enough" : "missing"}><span>同種靈植</span><b>{props.warehouse.crops[selected.species]} / {required}</b></li>
              <li className={heldMaterial(material) >= materialCost ? "enough" : "missing"}><span>{material}</span><b>{heldMaterial(material)} / {materialCost}</b></li>
              <li className={coins !== null && coins >= cost ? "enough" : "missing"}><span>金幣</span><b>{coins ?? "確認中"} / {cost}</b></li>
            </ul>
            <p role="status">{yellowReady ? "材料與金幣已足夠" : "材料或金幣尚未備齊"}</p>
            <button type="button" className="pot-craft-button" onClick={() => select({ ...selected, level: 1 })}>查看黃階合成配方</button>
          </> : <>
            <div className="pot-effects pot-ability-compare" aria-label="盆栽作用">
              <p className="pot-ability-heading">
                <strong>{abilityTitle(ability)}</strong>
                {ability.kind === "chaos" && <small>每滿 {ability.displayedHours} 小時</small>}
              </p>
              <p className="pot-ability-ranks">
                <span aria-label={labeledRank("本階", grade, ability)}>{grade}階 {abilityValue(ability)}</span>
                {nextAbility
                  ? <><span aria-hidden="true">→</span><span aria-label={labeledRank("下一階", nextAbility.grade, nextAbility.ability)}>{nextAbility.grade}階 {abilityValue(nextAbility.ability)}</span></>
                  : <small>已達最高階</small>}
              </p>
              <div className="pot-ability-footnotes">
                <small>洞府靈韻 +{caveLingyunBonus}（上限 120）</small>
                <small title={chaosRewardLabel} aria-label={chaosRewardLabel && chaosTimeLabel ? chaosTimeLabel + "；" + chaosRewardLabel : undefined}>{chaosInline ?? (abilityEnabled ? "展示時生效" : "核定值・尚未啟用")}</small>
              </div>
            </div>
            <h5 className="pot-material-title"><span>合成所需材料</span><span>持有 ／ 需求</span></h5>
            <ul className="pot-requirements" aria-label="合成所需材料">
              <li className={available < required ? "missing" : "enough"}><span>{sourceGrade ? sourceGrade + "階同種盆栽" : land.cropName + "靈植"}</span><b>{available} / {required}</b></li>
              <li className={heldMaterial(material) < materialCost ? "missing" : "enough"}><span>{material}</span><b>{heldMaterial(material)} / {materialCost}</b></li>
              <li className={coins !== null && coins >= cost ? "enough" : "missing"}><span>金幣</span><b>{coins ?? "確認中"} / {cost}</b></li>
            </ul>
            {sourceGrade && displayed && <label className="pot-display-choice"><input type="checkbox" checked={useDisplayed} disabled={props.busy || stage === "working" || shortages.length > 0} onChange={e => setUseDisplayed(e.target.checked)}/>使用展示中的{sourceGrade}階盆栽；合成品接替展示</label>}
            {selectedOwnedPot && <div className="pot-placement-action">
              <button type="button" disabled={!selectedOwnedPot || !inventoryAvailable || props.busy || placementPending || stage === "working" || stage === "failed" || shortages.length > 0} onClick={() => selectedOwnedPot && void changePlacement(selectedOwnedPot)}>
                {placementPending ? "處理中…" : selectedOwnedPot?.displayed ? "取下盆栽" : "展示盆栽"}
              </button>
              <small>{selectedOwnedPot ? selectedOwnedPot.displayed ? "目前展示中" : "展示於該品種的固定位置" : "尚未持有這款盆栽"}</small>
            </div>}
            {placementStatus && <p role="status" aria-live="polite">{placementStatus}</p>}
            <p>首次取得圖鑑獎勵：{POT_FIRST_UNLOCK_REWARDS[grade]} 金幣{discovered && "（已解鎖）"}</p>
            {!shortages.length && <p role="status" aria-live="polite">{stage === "working" ? "正在確認合成…" : stage === "success" ? "合成成功，產品已入庫。" : stage === "failed" ? "尚未確認合成結果，請重新讀取農田，勿重複送出。" : ready ? "材料與金幣已足夠，可合成" : "暫不可合成，請補齊所需材料或金幣"}</p>}
            {shortages.length > 0 && <div role="alert">
              <p>材料不足，合成未執行。請更新盤點後，再查看庫存。</p>
              <ul>{shortages.map(item => <li key={item.name}>{item.name}：需求 {item.required}、持有 {item.held}、缺少 {item.missing}</li>)}</ul>
              {props.refreshFarm && <button type="button" disabled={props.busy} onClick={() => void refreshAfterShortage()}>更新合成材料</button>}
            </div>}
            {walletError && <button type="button" onClick={() => void reloadWallet()}>金幣讀取失敗，重新確認</button>}
            <button type="button" className="pot-craft-button" disabled={!ready} onClick={() => void synthesize()}>{stage === "working" ? "合成中…" : `合成${grade}階盆栽`}</button>
          </>}
        </aside>
      </div>
    </div>
  </section>;
}
