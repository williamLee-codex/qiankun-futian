import { useEffect, useRef, useState } from "react";
import { FARM_V2_LANDS, type FarmLandId } from "./canonicalLandData";
import { POT_GRADES, POT_GRADE_COSTS, POT_FIRST_UNLOCK_REWARDS } from "./potRuntime";
import { workshopState, planWorkshopMutation, type WorkshopCommand, type WorkshopWarehouse } from "./workshopRuntime";
import "./potSynthesisGrid.css";
import type { SynthesisMaterialShortage } from "./farmV2ApiClient";
import { potDisplayBonus } from "./potDisplayRuntime";
import { getExchangeRate } from "./canonicalEconomyData";

type Selection = { species: FarmLandId; level: number };
const gradeColors = ["#b7e3b0", "#d5c36a", "#70b9ef", "#c19bef", "#efcd73", "#f08d8d", "#dfc5ff"];
const imageFor = (s: Selection) => `${import.meta.env.BASE_URL ?? "/"}images/plants/${s.species}-${s.level}.webp`;

export function PotSynthesisGrid(props: {
  warehouse: WorkshopWarehouse;
  busy: boolean;
  readWallet: () => Promise<{ coins: number }>;
  transact: (command: WorkshopCommand, onShortage?: (shortages: SynthesisMaterialShortage[]) => void) => Promise<boolean>;
  refreshFarm?: () => Promise<boolean>;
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
  const material = selected.level <= 3 ? "蘊靈砂" : "九霄玉髓";
  const materialCost = [1, 1, 4, 2, 4, 10][Math.max(0, selected.level - 1)];
  const required = selected.level === 1 ? 3 : selected.species === 6 ? 2 : 3;
  const sourceGrade = POT_GRADES[selected.level - 2];
  const displayed = state.pots.find(p => p.species === selected.species && p.displayed && p.grade === sourceGrade);
  const selectedOwnedPot = selected.level > 0 ? state.pots.find(p => p.species === selected.species && p.grade === grade && p.displayed) ?? state.pots.find(p => p.species === selected.species && p.grade === grade && !p.displayed) : undefined;
  const available = selected.level === 1 ? props.warehouse.crops[selected.species] : state.pots.filter(p => p.species === selected.species && p.grade === sourceGrade && !p.displayed).length + (useDisplayed && displayed ? 1 : 0);
  const cost = POT_GRADE_COSTS[grade].coins;
  const exchange = getExchangeRate(selected.species);
  const yellowReady = props.warehouse.crops[selected.species] >= 3 && heldMaterial("蘊靈砂") >= 1 && coins !== null && coins >= POT_GRADE_COSTS.黃.coins;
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
    <header><div><h3>靈植合成圖鑑</h3><p>點選目標盆栽，查看配方與合成條件</p></div><p>蘊靈砂 {heldMaterial("蘊靈砂")} · 九霄玉髓 {heldMaterial("九霄玉髓")}<br/>金幣 {coins === null ? "確認中" : coins}</p></header>
    <div className="pot-synthesis-layout">
      <div className="pot-grid-scroll"><div className="pot-grid" aria-label="六物種七階總覽">
        <span aria-hidden="true"/>{FARM_V2_LANDS.map(l => <strong className="pot-grid-heading" key={l.id}>{l.cropName}</strong>)}
        {Array.from({ length: 7 }, (_, level) => [<strong className="pot-grade-heading" key={`grade-${level}`}>{level === 0 ? "靈植" : POT_GRADES[level - 1] + "階"}</strong>, ...FARM_V2_LANDS.map(l => {
          const s = { species: l.id, level }; const g = POT_GRADES[level - 1];
          const count = level === 0 ? props.warehouse.crops[l.id] : state.pots.filter(p => p.species === l.id && p.grade === g).length;
          const active = selected.species === l.id && selected.level === level;
          return <button type="button" key={`${l.id}-${level}`} className={`pot-grid-cell${active ? " selected" : ""}`} style={{ borderColor: gradeColors[level] }} aria-pressed={active} aria-label={`${l.cropName} ${level === 0 ? "靈植" : g + "階盆栽"}，持有 ${count}`} disabled={stage === "working" || props.busy || placementPending || shortages.length > 0} onClick={() => select(s)}>
            <img src={imageFor(s)} alt="" width="128" height="192" loading="eager"/><small>持有 {count}</small>
          </button>;
        })]).flat()}
      </div></div>
      <div className="pot-recipe-column">
          <div className="pot-placement-action">
            <button type="button" disabled={!selectedOwnedPot || !inventoryAvailable || props.busy || placementPending || stage === "working" || stage === "failed" || shortages.length > 0} onClick={() => selectedOwnedPot && void changePlacement(selectedOwnedPot)}>
              {placementPending ? "處理中…" : selectedOwnedPot?.displayed ? "取下盆栽" : "展示盆栽"}
            </button>
            <small>{selectedOwnedPot ? selectedOwnedPot.displayed ? "此盆栽目前展示中" : "按下後將此盆栽展示於洞府可用位置" : selected.level === 0 ? "靈植不能展示，請選擇已持有的盆栽" : "尚未持有此款盆栽，合成後即可展示"}</small>
            {placementStatus && <p role="status" aria-live="polite">{placementStatus}</p>}
          </div>
      <aside className={`pot-recipe ${stage === "working" ? "working" : ""}`} aria-label="選中配方">
        <img className="pot-result-image" src={imageFor(selected)} alt={`${land.cropName}${selected.level ? grade + "階盆栽" : "靈植"}`} width="128" height="192"/>
        <div className="pot-recipe-info"><h4>{land.cropName} · {selected.level ? grade + "階盆栽" : "靈植"}</h4>
        {selected.level === 0 ? <>
          <p>持有 {props.warehouse.crops[selected.species]} 株靈植</p>
          <div className="pot-effects"><strong>來源與用途</strong>
            <p>{land.landName} · 生長 {land.growthHours} 小時 · 容量 {land.capacity} 株</p>
            <p>兌換：{exchange.cropQuantity} 株 → {exchange.rewardQuantity} {exchange.currency === "coins" ? "金幣" : "水晶"}</p>
            <small>可用於兌換或合成盆栽；靈植本身沒有展示加成。</small>
          </div>
          <h5>合成黃階盆栽所需</h5>
          <ul className="pot-requirements">
            <li className={props.warehouse.crops[selected.species] >= 3 ? "enough" : "missing"}>同種靈植<b>{props.warehouse.crops[selected.species]} / 3</b></li>
            <li className={heldMaterial("蘊靈砂") >= 1 ? "enough" : "missing"}>蘊靈砂<b>{heldMaterial("蘊靈砂")} / 1</b></li>
            <li className={coins !== null && coins >= POT_GRADE_COSTS.黃.coins ? "enough" : "missing"}>金幣<b>{coins ?? "確認中"} / {POT_GRADE_COSTS.黃.coins}</b></li>
          </ul>
          <small>黃階展示後：靈韻 +{potDisplayBonus(selected.species, "黃")} · 好友上限 +{potDisplayBonus(selected.species, "黃")}。首次取得獎勵 {POT_FIRST_UNLOCK_REWARDS.黃} 金幣。</small>
          <p>{yellowReady ? "黃階所需材料與金幣齊全" : "黃階尚缺上方標示的材料或金幣"}</p>
          <button type="button" onClick={() => select({ ...selected, level: 1 })}>查看黃階合成配方</button>
        </> : <>
          <div className="pot-effects" aria-label="盆栽作用">
            <strong>盆栽作用（展示後生效）</strong>
            <p>靈韻 +{potDisplayBonus(selected.species, grade)} · 好友上限 +{potDisplayBonus(selected.species, grade)}</p>
            <small>靈韻每達 20 點解鎖下一陳設位，最多 6 位。同物種僅一株生效，取下即停止加成。</small>
          </div>
          <h5>所需盆栽及材料</h5>
          <ul className="pot-requirements">
            <li className={available < required ? "missing" : "enough"}>{selected.level === 1 ? land.cropName + "靈植" : sourceGrade + "階同種盆栽"}<b>{available} / {required}</b></li>
            <li className={heldMaterial(material) < materialCost ? "missing" : "enough"}>{material}<b>{heldMaterial(material)} / {materialCost}</b></li>
            <li className={coins !== null && coins >= cost ? "enough" : "missing"}>金幣<b>{coins ?? "確認中"} / {cost}</b></li>
          </ul>
          {selected.level > 1 && displayed && <label className="pot-display-choice"><input type="checkbox" checked={useDisplayed} disabled={props.busy || stage === "working" || shortages.length > 0} onChange={e => setUseDisplayed(e.target.checked)}/>使用展示中的 {sourceGrade} 階盆栽，並以成品替換</label>}
          {state.potGallery[`${selected.species}:${grade}`] === undefined && <p>首次取得圖鑑獎勵：{POT_FIRST_UNLOCK_REWARDS[grade]} 金幣</p>}
          {!shortages.length && <p role="status" aria-live="polite">{stage === "working" ? "靈氣匯聚中，正在確認合成…" : stage === "success" ? "合成成功！成品已列入盆栽持有統計。" : stage === "failed" ? "尚未確認合成結果，請先更新農田並查核庫存，暫勿重複送出。" : ready ? "材料與金幣齊全，可以合成" : "暫不可合成，請補足上方標示的缺項"}</p>}
          {shortages.length > 0 && <div role="alert">
            <p>材料不足，合成未執行。請更新農田後再查看庫存。</p>
            <ul>{shortages.map(item => <li key={item.name}>{item.name}：需求 {item.required}、持有 {item.held}、缺少 {item.missing}</li>)}</ul>
            {props.refreshFarm && <button type="button" disabled={props.busy} onClick={() => void refreshAfterShortage()}>更新合成材料</button>}
          </div>}
          {walletError && <button type="button" onClick={() => void reloadWallet()}>金幣讀取失敗，重新確認</button>}
          <button type="button" className="pot-craft-button" disabled={!ready} onClick={() => void synthesize()}>{stage === "working" ? "合成中…" : `合成${grade}階盆栽`}</button>
          <small>金幣與材料以伺服器最後確認為準。</small>
        </>}
        </div>
      </aside>
      </div>
    </div>

  </section>;
}
