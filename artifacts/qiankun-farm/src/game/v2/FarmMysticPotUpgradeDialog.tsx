import { useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import type { PotAsset } from "./workshopRuntime";

export function FarmMysticPotUpgradeDialog({ pots, onClose, onUpgrade }: {
  pots: PotAsset[];
  onClose: () => void;
  onUpgrade: (potId: string) => Promise<void>;
}) {
  const id=useId();
  const [potId,setPotId]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const submitting=useRef(false);
  const eligible=pots.filter(pot => ["黃","黄"].includes(pot.grade) && FARM_V2_LANDS.some(land => land.id===pot.species));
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
      setNotice(code==="FARM_TALISMAN_NO_STOCK" ? "沒有可用的玄級盆栽升級符。"
        : code==="FARM_MYSTIC_POT_NOT_ELIGIBLE" ? "這盆目前無法升級。請更新庫存後再選。"
        : "暫時無法確認升級結果。重試同一盆栽不會重複扣符。");
    } finally {
      submitting.current=false;
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => {if(!open&&!submitting.current)onClose();}}>
    <DialogContent className="farm-v2-operation-dialog farm-v2-mystic-pot-upgrade-dialog">
      <DialogTitle>玄級盆栽升級符</DialogTitle>
      <DialogDescription>使用 1 張符，將任一品種的黃級盆栽升為同品種的玄級。展示中的盆栽會留在原位。</DialogDescription>
      {eligible.length===0 ? <p>目前沒有可升級的黃級盆栽。</p> : <>
        <label htmlFor={id}>選擇黃級盆栽</label>
        <select id={id} value={selected?.id ?? ""} disabled={busy} onChange={event=>setPotId(event.target.value)}>
          <option value="">請選擇</option>
          {eligible.map((pot,index)=><option key={pot.id} value={pot.id}>
            {FARM_V2_LANDS.find(land=>land.id===pot.species)?.cropName} · 黃級 · {pot.displayed?"展示中":"未展示"} · #{index+1}
          </option>)}
        </select>
        <button type="button" disabled={busy||!selected} onClick={()=>void upgrade()}>使用 1 張升級符</button>
      </>}
      {notice&&<p role="alert">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
