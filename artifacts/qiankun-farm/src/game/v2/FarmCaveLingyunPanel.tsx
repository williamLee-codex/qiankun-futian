import { type Ref } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { POT_GRADES } from "./potRuntime";
import { CAVE_LIGHT_LABELS, type CaveLingyunSnapshot } from "./caveLingyunSnapshot";
import "./farmCaveLingyunPanel.css";

function CaveLightLabel({ tier }: { tier: CaveLingyunSnapshot["lightTier"] }) {
  const label = CAVE_LIGHT_LABELS[tier];
  // The approved font subset lacks Number Forms on some devices.
  const visual = label.replace(/[ⅠⅡⅢⅣⅤ]/g, (glyph) =>
    ["I", "II", "III", "IV", "V"]["ⅠⅡⅢⅣⅤ".indexOf(glyph)] ?? glyph
  );
  return visual === label ? label : <>
    <span className="sr-only">{label}</span><span aria-hidden="true">{visual}</span>
  </>;
}

export function FarmCaveDisplayBrowser(props: {
  snapshot: CaveLingyunSnapshot | null;
  selection: number;
  decorName?: string;
  busy: boolean;
  contributionRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onBrowse: (delta: -1 | 1) => void;
  onContributions: () => void;
  onManage: () => void;
}) {
  const snapshot = props.snapshot;
  const slot = snapshot?.slots.find((s) => s.slot === props.selection);
  return <section aria-label="洞府靈韻與展示位" className="farm-lingyun-interior">
    <div className="farm-lingyun-display-header">
      {snapshot && slot ? <div className="farm-lingyun-inplace-summary">
        <span>洞府靈韻 <b>{snapshot.total}／{snapshot.max}</b></span>
        <span><CaveLightLabel tier={snapshot.lightTier} /></span>
      </div> : <p className="farm-lingyun-unavailable">暫時無法讀取洞府靈韻。</p>}
      <button type="button" className="farm-lingyun-display-close" aria-label="關閉展示位面板" onClick={props.onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
      </button>
    </div>
    {snapshot && slot && <>
      <div className="farm-lingyun-carousel" role="group" aria-label="切換洞府展示位">
        <button type="button" className="farm-lingyun-arrow" aria-label="上一個展示位" onClick={() => props.onBrowse(-1)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
        </button>
        <div className="farm-lingyun-selected" aria-live="polite" aria-atomic="true">
          <b>第 {slot.slot} 位／{snapshot.slots.length}</b>
          <span>{props.decorName ?? "空位"}</span>
          <span className="farm-lingyun-slot-requirement">
            <span>門檻 {slot.threshold} 靈韻</span> <strong>{slot.unlocked ? "已解鎖" : "未解鎖"}</strong>
          </span>
        </div>
        <button type="button" className="farm-lingyun-arrow" aria-label="下一個展示位" onClick={() => props.onBrowse(1)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
        </button>
      </div>
      <div className="farm-lingyun-inplace-footer">
        <span>已解鎖 {snapshot.unlockedCount}／{snapshot.slots.length} 位</span>
        <span>{snapshot.nextRequired === null ? "全部解鎖" : `下一位還需 ${snapshot.nextRequired} 靈韻`}</span>
      </div>
      <div className="farm-lingyun-inplace-actions">
        <button type="button" ref={props.contributionRef} aria-haspopup="dialog" onClick={props.onContributions}>盆栽貢獻</button>
        <button type="button" disabled={props.busy || !slot.unlocked} onClick={props.onManage}>管理陳設</button>
      </div>
    </>}
  </section>;
}

export function FarmCaveLingyunPanel(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  snapshot: CaveLingyunSnapshot | null;
}) {
  const snapshot = props.snapshot;
  return <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogContent
      className="farm-lingyun-board"
      onCloseAutoFocus={(event) => { event.preventDefault(); props.onReturnFocus(); }}
    >
      <DialogTitle>盆栽靈韻貢獻</DialogTitle>
      {!snapshot ? <DialogDescription className="farm-lingyun-unavailable">暫時無法讀取洞府靈韻。</DialogDescription> : <>
        <DialogDescription className="farm-lingyun-summary">
          <span>靈韻總值 <b>{snapshot.total}／{snapshot.max}</b></span>
          <span><CaveLightLabel tier={snapshot.lightTier} /></span>
        </DialogDescription>
        <section aria-label="六種展示盆栽">
          <h3>展示盆栽</h3>
          <ul className="farm-lingyun-pots">
            {snapshot.displayed.map((pot) => {
              const plant = FARM_V2_LANDS[pot.species - 1];
              const level = pot.grade ? POT_GRADES.indexOf(pot.grade) + 1 : 0;
              return <li key={pot.species}>
                <span className="farm-lingyun-pot-art" aria-hidden="true">
                  {level > 0 && <img alt="" draggable={false} src={`${import.meta.env.BASE_URL}images/plants/${pot.species}-${level}.webp`} />}
                </span>
                <b>{plant.cropName}</b>
                <span>{pot.grade ? pot.grade + "級" : "未配置"}</span>
                <strong>靈韻 +{pot.contribution}</strong>
              </li>;
            })}
          </ul>
        </section>
      </>}
    </DialogContent>
  </Dialog>;
}
