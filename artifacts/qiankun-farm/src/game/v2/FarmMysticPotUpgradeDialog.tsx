import { useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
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
  const groups=FARM_V2_LANDS.map(land=>({
    name:land.cropName, species:land.id, pots:eligible.filter(pot=>pot.species===land.id),
  })).filter(group=>group.pots.length>0);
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
  return <Dialog open onOpenChange={open => {if(!open&&!submitting.current)onClose();}}>
    <DialogContent className="farm-v2-operation-dialog farm-v2-mystic-pot-upgrade-dialog">
      <DialogTitle>{rule.name}</DialogTitle>
      <DialogDescription>使用 1 張符，將任一品種的{from}盆栽升為同品種的{rule.to}級。展示中的盆栽會留在原位。</DialogDescription>
      {eligible.length===0 ? <p>目前沒有可升級的{from}盆栽。</p> : <>
        <label htmlFor={id}>選擇{from}盆栽</label>
        <select id={id} value={selected?.id ?? ""} disabled={busy} onChange={event=>setPotId(event.target.value)}>
          <option value="">請選擇</option>
          {groups.map(group=><optgroup key={group.species} label={
            `${group.name}：${group.pots.length} 盆，${group.pots.filter(pot=>pot.displayed).length} 盆展示中`}>
            {group.pots.map((pot,index)=><option key={pot.id} value={pot.id}>
              {group.name} · {from} · {pot.displayed?"展示中":"未展示"} · #{index+1}
            </option>)}
          </optgroup>)}
        </select>
        <button type="button" disabled={busy||!selected} onClick={()=>void upgrade()}>使用 1 張升級符</button>
      </>}
      {notice&&<p role="alert">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
