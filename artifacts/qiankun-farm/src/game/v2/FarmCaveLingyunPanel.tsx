import type { CSSProperties } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { POT_GRADES } from "./potRuntime";
import { CAVE_LIGHT_LABELS, type CaveLingyunSnapshot } from "./caveLingyunSnapshot";
import "./farmCaveLingyunPanel.css";

export function FarmCaveLingyunPanel(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  snapshot: CaveLingyunSnapshot | null;
}) {
  const snapshot = props.snapshot;
  const lightLabel = snapshot ? CAVE_LIGHT_LABELS[snapshot.lightTier] : "";
  // The approved Taiwanese font subset lacks Number Forms on some devices.
  // Render equivalent Latin strokes and preserve the exact label for readers.
  const visualLightLabel = lightLabel.replace(/[ⅠⅡⅢⅣⅤ]/g, (glyph) =>
    ["I", "II", "III", "IV", "V"]["ⅠⅡⅢⅣⅤ".indexOf(glyph)] ?? glyph
  );
  return <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogContent
      className="farm-lingyun-board"
      onCloseAutoFocus={(event) => { event.preventDefault(); props.onReturnFocus(); }}
    >
      <DialogTitle>洞府靈韻</DialogTitle>
      {!snapshot ? <DialogDescription className="farm-lingyun-unavailable">暫時無法讀取洞府靈韻。</DialogDescription> : <>
        <DialogDescription className="farm-lingyun-summary">
          <span>靈韻總值 <b>{snapshot.total}／{snapshot.max}</b></span>
          <span>{visualLightLabel === lightLabel ? lightLabel : <>
            <span className="sr-only">{lightLabel}</span>
            <span aria-hidden="true">{visualLightLabel}</span>
          </>}</span>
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
        <section aria-label="洞府展示位">
          <h3>洞府展示位</h3>
          <ol className="farm-lingyun-slots">
            {snapshot.slots.map((slot) => <li key={slot.slot} data-unlocked={slot.unlocked}>
              <span>第 {slot.slot} 位</span>
              <span>門檻 {slot.threshold}</span>
              <b>{slot.unlocked ? "已解鎖" : "未解鎖"}</b>
            </li>)}
          </ol>
        </section>
        <p className="farm-lingyun-footer">
          <span>已解鎖 {snapshot.unlockedCount}／{snapshot.slots.length} 位</span>
          <b>{snapshot.nextRequired === null ? "展示位已全部解鎖" : `下一位還需 ${snapshot.nextRequired} 點靈韻`}</b>
        </p>
      </>}
    </DialogContent>
  </Dialog>;
}

/** Place the numerical area on the plaque's upper edge without occupying its hitbox. */
export function caveLingyunPlaquePosition(cave: { x: number; y: number; w: number }): CSSProperties {
  return { left: `${cave.x + cave.w / 2}%`, top: `${cave.y}%` };
}
