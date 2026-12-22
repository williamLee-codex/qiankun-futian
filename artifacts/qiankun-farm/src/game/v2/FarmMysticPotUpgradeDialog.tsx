import { useId, useRef, useState } from "react";
import { FarmItemActionDialog } from "./FarmItemActionDialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import type { PotAsset } from "./workshopRuntime";

import { planterUpgradeRules, type PlanterUpgradeItem } from "./planterUpgradeRules";

export function FarmMysticPotUpgradeDialog({ item, pots, onClose, onUpgrade }: {
  item: PlanterUpgradeItem;
  pots: PotAsset[];
  onClose: () => void;
  onUpgrade: (potId: string) => Promise<void>;
}) {
  const rule=planterUpgradeRules[item];
  const from=rule.from+"級";
  const id=useId();
  const [potId,setPotId]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const submitting=useRef(false);
  const eligible=pots.filter(pot => pot.grade.replace("黄","黃") === rule.from && FARM_V2_LANDS.some(land => land.id===pot.species));
  const selected=eligible.find(pot=>pot.id===potId);
  async function upgrade() {
    if (!selected || submitting.current) return;
    submitting.current=true;
    setBusy(true);
    setNotice("");
    try {
      await onUpgrade(selected.id);
      onClose();
    } catch (error) {
      const code=error instanceof Error ? error.message : "";
      setNotice(code==="FARM_TALISMAN_NO_STOCK" ? `沒有可用的${rule.name}。`
        : code==="FARM_MYSTIC_POT_NOT_ELIGIBLE" ? "這盆目前無法升級。請更新庫存後再選。"
        : "暫時無法確認升級結果。重試同一盆栽不會重複扣符。");
    } finally {
      submitting.current=false;
      setBusy(false);
    }
  }
  const itemImage = `${import.meta.env.BASE_URL ?? "/"}images/farm/items/${item === "yellow_upgrade" ? "yellow-upgrade" : "mystic-upgrade"}.webp`;

  return <FarmItemActionDialog
    title={rule.name}
    image={itemImage}
    name={rule.name}
    held={null}
    purpose={<>
      <p>使用 1 張符，將任一品種的{from}盆栽升為同品種的{rule.to}級。展示中的盆栽會留在原位。</p>
      {eligible.length === 0 ? <p>目前沒有可升級的{from}盆栽。</p> : <>
        <label htmlFor={id}>選擇{from}盆栽</label>
        <select id={id} value={selected?.id ?? ""} disabled={busy} onChange={event => setPotId(event.target.value)}>
          <option value="">請選擇</option>
          {eligible.map((pot, index) => <option key={pot.id} value={pot.id}>
            {FARM_V2_LANDS.find(land => land.id === pot.species)?.cropName} · {from} · {pot.displayed ? "展示中" : "未展示"} · #{index + 1}
          </option>)}
        </select>
      </>}
    </>}
    confirmLabel="使用 1 張升級符"
    busy={busy}
    disabledReason={eligible.length === 0 ? `目前沒有可升級的${from}盆栽。` : selected ? "" : "請先選擇要升級的盆栽。"}
    notice={notice}
    hideConfirm={eligible.length === 0}
    onCancel={onClose}
    onConfirm={() => void upgrade()}
  />;
}
